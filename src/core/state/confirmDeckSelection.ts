import type { InstanceId, Player } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import type { ChoiceDeckOrigin, RecordedChoice } from '../history/chain';
import { failOperation, type OperationFailure } from '../operations/operationMessages';
import type { GameState } from './gameState';
import { getLayouts, restrictOriginalToSlots, type View } from './identityLayouts';
import { getCandidates, matchInstances } from './instanceAssignments';
import { failAbsentDeckCard, queryDeckPresence } from './queryDeckPresence';
import { getExchangeableCopies } from './deckCopyExchange';
import { getChoiceDeckPlayer } from '../history/chain';

type Confirmation = { ok: true; value: GameState } | OperationFailure;

/** 個体・結果の別名・表示用の枠を区別し、選択者から見てあり得る所在を返す。 */
export function getSelectionSlots(state: GameState, id: InstanceId, view: View) {
  const original = (state.identitySources ?? state.cards).some(card => card.instanceId === id);
  const direct = state.cards.findIndex(card => card.instanceId === id);
  if (state.limitedViews?.includes(view)) {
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
  for (const layout of getLayouts(state, view)) {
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

/** 選択者から見て、結果の別名や枠に対応する名前が一つに定まるかを調べる。 */
export function getDeckSelectionIdentity(state: GameState, id: InstanceId, actor: Player) {
  const sources = state.identitySources ?? state.cards;
  const original = sources.find(card => card.instanceId === id);
  if (original) return original.identity;
  const direct = state.cards.findIndex(card => card.instanceId === id);
  const candidates = state.limitedViews?.includes(actor)
    ? getSelectionSlots(state, id, actor).flatMap(slot => getCandidates(state.cards[slot], actor))
    : getLayouts(state, actor).flatMap(layout => {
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

function couldSelectSameCard(state: GameState, id: InstanceId, other: InstanceId, view: View) {
  const sources = state.identitySources ?? state.cards;
  const original = sources.some(row => row.instanceId === id);
  const otherOriginal = sources.some(row => row.instanceId === other);
  if (original && otherOriginal) return id === other;
  if (state.limitedViews?.includes(view)) {
    const slots = getSelectionSlots(state, other, view);
    return getSelectionSlots(state, id, view).some(i => slots.includes(i));
  }
  const index = (key: InstanceId, layout: ReturnType<typeof getLayouts>[number]) => {
    const bound = layout.bindings.findIndex(row => row.includes(key));
    return bound >= 0 ? bound : state.cards.findIndex(card => card.instanceId === key);
  };
  return getLayouts(state, view).some(layout => {
    if (original) return layout.domains[index(other, layout)]?.includes(id);
    if (otherOriginal) return layout.domains[index(id, layout)]?.includes(other);
    return index(id, layout) === index(other, layout);
  });
}

function confirmCopy(state: GameState, player: Player, id: InstanceId, catalog: Catalog,
  viewer: Player, previous: ReadonlySet<InstanceId>): Confirmation {
  const deck = new Set(state.cards.flatMap(({ location }, i) =>
    location.zone === 'deck' && location.player === player ? [i] : []));
  const actual = getSelectionSlots(state, id, 'actual');
  const seen = getSelectionSlots(state, id, viewer);

  if (seen.length && actual.length && seen.every(i => deck.has(i))
    && actual.every(i => deck.has(i))) {
    return { ok: true, value: state };
  }
  const original = (state.identitySources ?? state.cards).find(card => card.instanceId === id);
  const identity = original?.identity ?? getDeckSelectionIdentity(state, id, viewer);
  const name = identity?.kind === 'known'
    && catalog.cards.find(card => card.konamiId === identity.konamiId)?.name;
  if (!seen.some(i => deck.has(i))) {
    const presence = seen.length && identity.kind === 'known'
      && queryDeckPresence(state, identity.konamiId, catalog, player, viewer).presence;
    if (presence === 'absent' && identity.kind === 'known') {
      return failAbsentDeckCard(player, identity.konamiId, name || undefined);
    }
    return failOperation('instance-not-in-origin', id);
  }
  const unknown = failOperation('deck-selection-unknown', id, [], name ? `「${name}」` : undefined);
  const copies = getExchangeableCopies(state, id);
  for (const used of previous) copies.delete(used);
  const canBeAbsent = ([viewer, 'actual'] as const).some(view => {
    const layouts = state.limitedViews?.includes(view)
      ? [state.cards.map(card => getCandidates(card, view))]
      : getLayouts(state, view).map(layout => layout.domains);
    return !layouts.length || layouts.some(domains => matchInstances(domains.map((row, i) =>
      deck.has(i) ? row.filter(candidate => !copies.has(candidate)) : row)));
  });
  if (canBeAbsent || copies.size < 2) {
    if (identity.kind === 'known') {
      const presence = queryDeckPresence(state, identity.konamiId, catalog, player,
        viewer, undefined, [...previous]);
      if (presence.presence === 'undetermined') {
        return { ok: false, status: presence.status, diagnostic: presence.diagnostic };
      }
    }
    if (identity.kind === 'anonymous' && canBeAbsent) {
      return { ...unknown, diagnostic: { ...unknown.diagnostic, code: 'deck-presence-unknown' } };
    }
    return unknown;
  }
  const next = { ...state, players: { ...state.players } };
  if (!restrictOriginalToSlots(next, viewer, id, deck)) return unknown;
  return { ok: true, value: next };
}

/** 先に選んだ代表を固定してから次の 1 枚を証明し、同じ残り枚数を二重に使わない。 */
export function confirmDeckSelection(state: GameState, origin: ChoiceDeckOrigin,
  ids: readonly InstanceId[], catalog: Catalog, viewer: Player): Confirmation {
  const previous = new Set<InstanceId>();
  for (const [i, id] of ids.entries()) {
    const player = getChoiceDeckPlayer(origin, i);
    if (!player) continue;
    if (previous.has(id)) return failOperation('instance-not-in-origin', id);
    for (const other of previous) {
      if (couldSelectSameCard(state, id, other, viewer)
        || couldSelectSameCard(state, id, other, 'actual')) {
        return failOperation('deck-selection-unknown', id);
      }
    }
    const result = confirmCopy(state, player, id, catalog, viewer, previous);
    if (!result.ok) return result;
    previous.add(id);
    state = result.value;
  }
  return { ok: true, value: state };
}

/** 選択時に所在が確定した個体だけ、記録したデッキで再確認する。 */
export function confirmRecordedDeckChoices(state: GameState, choices: readonly RecordedChoice[],
  catalog: Catalog, viewer: Player): Confirmation {
  for (const choice of choices) {
    if (!('cards' in choice) || !choice.fromDeck) continue;
    const next = confirmDeckSelection(state, choice.fromDeck, choice.cards, catalog, viewer);
    if (!next.ok) return next;
    state = next.value;
  }
  return { ok: true, value: state };
}
