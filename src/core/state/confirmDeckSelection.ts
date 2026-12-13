import type { InstanceId, Player } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import type { ChoiceDeckOrigin, RecordedChoice } from '../history/chain';
import type { LocatedCard, Location } from './cards';
import { failOperation, failUnknownFact, type OperationFailure }
  from '../operations/operationMessages';
import type { GameState } from './gameState';
import { getLayouts, restrictOriginalToSlots, type View } from './identityLayouts';
import { getCandidates, matchInstances } from './instanceAssignments';
import { failAbsentDeckCard, queryDeckPresence } from './queryDeckPresence';
import { getExchangeableCopies } from './deckCopyExchange';
import { getChoiceDeckPlayer } from '../history/chain';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from '../history/history';
import { compareRecordedReferences, describeRecordedIdentity, resolveRecordedReference }
  from './recordedCards';
import { confirmRecordedSelections } from './recordedSelection';
import { checkMainDeckLocation } from '../operations/checkMainDeckLocation';

type Confirmation = { ok: true; value: GameState } | OperationFailure;

/** 個体・結果の別名・表示用の枠を区別し、選択者から見てあり得る所在を返す。 */
export function getSelectionSlots(state: GameState, id: InstanceId, view: View, evaluator = '6') {
  if (isEvaluatorAtLeast(evaluator, '7')) return resolveRecordedReference(state, id).slots;
  const original = (state.identitySources ?? state.cards).some(card => card.instanceId === id);
  const direct = state.cards.findIndex(card => card.instanceId === id);
  const exact = getSelectionLayouts(state, view, evaluator);
  if (!exact.length && state.limitedViews?.includes(view)) {
    if (original) return state.cards.flatMap((card, i) => getCandidates(card, view).includes(id)
      ? [i] : []);
    // 縮約で失われた結果の束縛を、残した一案の位置で決めない。
    if (state.resultOwners?.some(row => row.resultId === id)
      || state.layouts?.actual.some(layout => layout.bindings.some(row => row.includes(id)))) {
      return state.cards.map((_, i) => i);
    }
    return direct < 0 ? [] : [direct];
  }
  const slots = new Set<number>();
  for (const layout of exact) {
    if (original) {
      layout.domains.forEach((row, i) => { if (row.includes(id)) slots.add(i); });
    } else {
      const bound = layout.bindings.findIndex(row => row.includes(id));
      if (bound >= 0) slots.add(bound);
      else if (direct >= 0) slots.add(direct);
    }
  }
  return [...slots];
}

function getSelectionLayouts(state: GameState, view: View, _evaluator: string) {
  return state.limitedViews?.includes(view) ? [] : getLayouts(state, view);
}

/** 選択者から見て、結果の別名や枠に対応する名前が一つに定まるかを調べる。 */
export function getDeckSelectionIdentity(state: GameState, id: InstanceId, actor: Player,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const sources = state.identitySources ?? state.cards;
  const original = sources.find(card => card.instanceId === id);
  if (original) return original.identity;
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const reference = resolveRecordedReference(state, id);
    const candidates = reference.originals ?? [];
    if (reference.kind === 'unknown') return { kind: 'unresolved' as const, candidates };
    return describeRecordedIdentity(new Map(sources.map(card => [card.instanceId, card.identity])),
      candidates);
  }
  const direct = state.cards.findIndex(card => card.instanceId === id);
  const exact = getSelectionLayouts(state, actor, evaluator);
  const candidates = !exact.length && state.limitedViews?.includes(actor)
    ? getSelectionSlots(state, id, actor).flatMap(slot => getCandidates(state.cards[slot], actor))
    : exact.flatMap(layout => {
      const bound = layout.bindings.findIndex(row => row.includes(id));
      return layout.domains[bound >= 0 ? bound : direct] ?? [];
    });
  const ids = new Set(candidates);
  const possible = sources.filter(card => ids.has(card.instanceId));
  const first = possible[0]?.identity;
  if (first?.kind === 'known' && possible.every(card => card.identity.kind === 'known'
    && card.identity.konamiId === first.konamiId)) return first;
  return { kind: 'unresolved' as const, candidates: [...ids] };
}

/** 同じ割り当てで二つの参照が同じ個体を指し得るかを調べる。 */
export function couldSelectSameCard(state: GameState, id: InstanceId, other: InstanceId,
  view: View, evaluator = '6') {
  if (isEvaluatorAtLeast(evaluator, '7')) {
    return compareRecordedReferences(state, id, other) !== 'different';
  }
  const sources = state.identitySources ?? state.cards;
  const original = sources.some(row => row.instanceId === id);
  const otherOriginal = sources.some(row => row.instanceId === other);
  if (original && otherOriginal) return id === other;
  const exact = getSelectionLayouts(state, view, evaluator);
  if (!exact.length && state.limitedViews?.includes(view)) {
    const slots = getSelectionSlots(state, other, view);
    const selected = getSelectionSlots(state, id, view);
    return !slots.length || !selected.length || selected.some(i => slots.includes(i));
  }
  const index = (key: InstanceId, layout: ReturnType<typeof getLayouts>[number]) => {
    const bound = layout.bindings.findIndex(row => row.includes(key));
    return bound >= 0 ? bound : state.cards.findIndex(card => card.instanceId === key);
  };
  return exact.some(layout => {
    const left = index(id, layout), right = index(other, layout);
    if ((!original && left < 0) || (!otherOriginal && right < 0)) return true;
    if (original) return layout.domains[right].includes(id);
    if (otherOriginal) return layout.domains[left].includes(other);
    return left === right;
  });
}

type HiddenOrigin = { player: Player; zone: 'deck' | 'hand' };

/** 手札とデッキで選んだ個体は、その領域のプレイヤーまで確かめる。 */
export function getHiddenOrigin(location: Location): HiddenOrigin | null {
  return location.zone === 'hand' || location.zone === 'deck'
    ? { zone: location.zone, player: location.player } : null;
}

function confirmCopy(state: GameState, { player, zone }: HiddenOrigin, id: InstanceId,
  catalog: Catalog, viewer: Player, previous: ReadonlySet<InstanceId>,
  evaluator: string): Confirmation {
  const slots = new Set(state.cards.flatMap(({ location }, i) =>
    location.zone === zone && location.player === player ? [i] : []));
  const actual = getSelectionSlots(state, id, 'actual');
  const seen = getSelectionSlots(state, id, viewer, evaluator);

  if (seen.length && actual.length && seen.every(i => slots.has(i))
    && actual.every(i => slots.has(i))) {
    return { ok: true, value: state };
  }
  const original = (state.identitySources ?? state.cards).find(card => card.instanceId === id);
  const identity = original?.identity ?? getDeckSelectionIdentity(state, id, viewer, evaluator);
  const name = identity?.kind === 'known'
    && catalog.cards.find(card => card.konamiId === identity.konamiId)?.name;
  if (!seen.some(i => slots.has(i))) {
    const presence = zone === 'deck' && seen.length && identity.kind === 'known'
      && queryDeckPresence(state, identity.konamiId, catalog, player, viewer,
        undefined, [], evaluator).presence;
    if (presence === 'absent' && identity.kind === 'known') {
      return failAbsentDeckCard(player, identity.konamiId, name || undefined);
    }
    return failOperation('instance-not-in-origin', id);
  }
  const code = zone === 'deck' ? 'deck-selection-unknown' : 'hand-selection-unknown';
  const unknown = failOperation(code, id, [], name ? `「${name}」` : undefined);
  const copies = getExchangeableCopies(state, id);
  for (const used of previous) copies.delete(used);
  const canBeAbsent = ([viewer, 'actual'] as const).some(view => {
    const exact = getSelectionLayouts(state, view, evaluator);
    const layouts = !exact.length && state.limitedViews?.includes(view)
      ? [state.cards.map(card => getCandidates(card, view))]
      : exact.map(layout => layout.domains);
    return !layouts.length || layouts.some(domains => matchInstances(domains.map((row, i) =>
      slots.has(i) ? row.filter(candidate => !copies.has(candidate)) : row)));
  });
  if (canBeAbsent || copies.size < 2) {
    if (zone === 'deck' && identity.kind === 'known') {
      const presence = queryDeckPresence(state, identity.konamiId, catalog, player,
        viewer, undefined, [...previous], evaluator);
      if (presence.presence === 'undetermined') {
        return { ok: false, status: presence.status, diagnostic: presence.diagnostic };
      }
    }
    if (zone === 'deck' && identity.kind === 'anonymous' && canBeAbsent) {
      return { ...unknown, diagnostic: { ...unknown.diagnostic, code: 'deck-presence-unknown' } };
    }
    return unknown;
  }
  const next = { ...state, players: { ...state.players } };
  if (!restrictOriginalToSlots(next, viewer, id, slots)) return unknown;
  return { ok: true, value: next };
}

/** 先に選んだ代表を固定してから次の 1 枚を証明し、同じ残り枚数を二重に使わない。 */
export function confirmHiddenSelection(state: GameState, origins: readonly (HiddenOrigin | null)[],
  ids: readonly InstanceId[], catalog: Catalog, viewer: Player,
  evaluator = CURRENT_EVALUATOR_VERSION): Confirmation {
  if (isEvaluatorAtLeast(evaluator, '7')) {
    return confirmRecordedSelections(state, origins, ids, catalog, evaluator);
  }
  const previous = new Set<InstanceId>();
  for (const [i, id] of ids.entries()) {
    const origin = origins[i];
    if (!origin) continue;
    if (previous.has(id)) return failOperation('instance-not-in-origin', id);
    const result = confirmCopy(state, origin, id, catalog, viewer, previous, evaluator);
    if (!result.ok) return result;
    previous.add(id);
    state = result.value;
  }
  // 手札とデッキの代表を決めた後の配置で、結果の別名との重複を調べる。
  previous.clear();
  for (const [i, id] of ids.entries()) {
    const origin = origins[i];
    if (!origin) continue;
    for (const other of previous) {
      if (couldSelectSameCard(state, id, other, viewer, evaluator)
        || couldSelectSameCard(state, id, other, 'actual')) {
        const code = origin.zone === 'deck' ? 'deck-selection-unknown' : 'hand-selection-unknown';
        return failOperation(code, id);
      }
    }
    previous.add(id);
  }
  return { ok: true, value: state };
}

/** デッキを選んだ従来の記録も共通の所在判定に通す。 */
export function confirmDeckSelection(state: GameState, origin: ChoiceDeckOrigin,
  ids: readonly InstanceId[], catalog: Catalog, viewer: Player,
  evaluator = CURRENT_EVALUATOR_VERSION): Confirmation {
  return confirmHiddenSelection(state, ids.map((_, i) => {
    const player = getChoiceDeckPlayer(origin, i);
    return player ? { zone: 'deck', player } : null;
  }), ids, catalog, viewer, evaluator);
}

/** 選択時に所在が確定した個体だけ、記録したデッキで再確認する。 */
export function confirmRecordedDeckChoices(state: GameState, choices: readonly RecordedChoice[],
  catalog: Catalog, viewer: Player, evaluator: string): Confirmation {
  for (const choice of choices) {
    if (!('cards' in choice) || !choice.fromDeck) continue;
    const next = confirmHiddenSelection(state, choice.cards.map((_, i) => {
      const player = getChoiceDeckPlayer(choice.fromDeck, i);
      if (player) return { zone: 'deck', player };
      const hand = choice.fromHand?.[i];
      return hand ? { zone: 'hand', player: hand } : null;
    }), choice.cards, catalog, viewer, evaluator);
    if (!next.ok) return next;
    state = next.value;
  }
  return { ok: true, value: state };
}

/** 手札から発動するときは、効果がカード名を指定する場合だけ、その名前も確かめる。 */
export function confirmHandSource(state: GameState, source: LocatedCard, catalog: Catalog,
  actor: Player, requiresName: boolean, evaluator = CURRENT_EVALUATOR_VERSION): Confirmation {
  if (source.location.zone !== 'hand') return { ok: true, value: state };
  const { instanceId, location } = source;
  const result = confirmHiddenSelection(state, [location], [instanceId], catalog, actor, evaluator);
  if (!result.ok) return result;
  const identity = getDeckSelectionIdentity(result.value, instanceId, actor, evaluator);
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const failure = checkMainDeckLocation(result.value, { ...source, identity }, catalog);
    if (failure) return failure;
  }
  return requiresName && identity.kind !== 'known'
    ? failUnknownFact(instanceId, 'konamiIds', []) : result;
}
