import type { Catalog } from '../catalog/definitions';
import { matchesRecord } from '../decoding/recordEquality';
import type { InstanceId, Player } from '../identifiers';
import { failOperation, unnamedCardsDiagnostic, type OperationFailure }
  from '../operations/operationMessages';
import type { LocatedCard } from './cards';
import { collectReferencedInstances } from './deckCopyExchange';
import type { GameState } from './gameState';
import { matchesLocation } from './locations';
import { isEvaluatorAtLeast } from '../history/history';
import { compareRecordedReferences, getRecordedOriginals, getSlotResultIds,
  refreshRecordedOrder, resolveRecordedReference, updateRecordedCards }
  from './recordedCards';
import { countRecordedMatches } from './recordedSelectorCount';
import { failAbsentDeckCard } from './queryDeckPresence';

/** 同時に選んだ手札・デッキの個体を、他の選択に使わない枠に結び付ける。 */
export function confirmRecordedSelections(state: GameState,
  origins: readonly ({ zone: 'deck' | 'hand'; player: Player } | null)[],
  ids: readonly InstanceId[], catalog: Catalog, evaluator: string) {
  const previous: InstanceId[] = [];
  for (const [index, origin] of origins.entries()) {
    if (!origin) continue;
    const instanceId = ids[index];
    const source = { instanceId, location: origin };
    const issue = checkRecordedSelection(state, source, catalog, previous, evaluator);
    if (issue) return issue;
    if (state.cards.some(card => card.instanceId === instanceId
      && matchesLocation(card.location, origin))) {
      previous.push(instanceId);
      continue;
    }
    const next = { ...state, players: { ...state.players } };
    const binding = bindRecordedSlot(next, source);
    if (binding) return binding;
    state = next;
    previous.push(instanceId);
  }
  return { ok: true, value: state } as const;
}

/** 記録した所在を照合し、区別する必要のない同名の個体だけを代表にできる。 */
export function checkRecordedSelection(state: GameState, source: LocatedCard, catalog: Catalog,
  previous: readonly InstanceId[], evaluator: string) {
  const { instanceId: id, location } = source;
  const reference = resolveRecordedReference(state, id);
  if (reference.kind === 'unknown') return refuseUnresolvedReference(state, id);
  const { slots } = reference;
  const matching = slots.filter(index => matchesLocation(state.cards[index].location, location));
  if (previous.includes(id)) return failOperation('instance-not-in-origin', id);
  if (matching.length && matching.length === slots.length
    && previous.every(other => compareRecordedReferences(state, id, other) === 'different')) {
    return;
  }
  const original = (state.identitySources ?? state.cards).find(card => card.instanceId === id);
  const isHidden = location.zone === 'deck' || location.zone === 'hand';
  if (isHidden && original?.identity.kind === 'known') {
    const { konamiId } = original.identity;
    const result = countRecordedMatches(state, catalog,
      { zones: [location.zone], side: 'actor', konamiIds: [konamiId] }, 1,
      { actor: location.player, evaluator, excluded: [...previous, ...state.reserved] });
    const recordedCopies = state.cards.some(card => card.instanceId !== id
      && !previous.includes(card.instanceId) && matchesLocation(card.location, location)
      && getRecordedOriginals(card).length === 1 && matchesRecord(card.identity, original.identity)
      && card.owner === original.owner);
    if (matching.length && result.kind === 'enough'
      && !recordedCopies && areExchangeable(state, original, previous)) return;
    if (location.zone === 'deck' && !matching.length && result.kind === 'short') {
      return failAbsentDeckCard(location.player, konamiId,
        catalog.cards.find(card => card.konamiId === konamiId)?.name);
    }
    if (location.zone === 'deck' && result.kind === 'unknown') {
      return { ok: false, status: '情報不足',
        diagnostic: { ...result.diagnostic, code: 'deck-presence-unknown' } } as const;
    }
  }
  if (isHidden && original?.identity.kind === 'anonymous' && matching.length
    && areExchangeable(state, original, previous)) {
    const pool = new Set((state.identitySources ?? state.cards)
      .filter(card => card.owner === original.owner
        && matchesRecord(card.identity, original.identity))
      .map(card => card.instanceId));
    const result = countRecordedMatches(state, catalog, { zones: [location.zone], side: 'actor' },
      1, { actor: location.player, evaluator, includedOriginals: pool,
        excluded: [...previous, ...state.reserved] });
    if (result.kind === 'enough') return;
    if (location.zone === 'deck' && result.kind === 'unknown') {
      return { ok: false, status: '情報不足',
        diagnostic: { ...result.diagnostic, code: 'deck-presence-unknown' } } as const;
    }
  }
  if (!matching.length) return failOperation('instance-not-in-origin', id);
  const code = location.zone === 'deck' ? 'deck-selection-unknown' : 'hand-selection-unknown';
  const ids = slots.map(index => state.cards[index].instanceId);
  const diagnostic = unnamedCardsDiagnostic(state, ids);
  return { ok: false, status: '情報不足', diagnostic: { ...diagnostic, code } } as const;
}

/** 一枚に決まらない参照は、名前を指定する手を示して拒否する。 */
export function refuseUnresolvedReference(state: GameState, id: InstanceId,
  path: readonly (string | number)[] = []) {
  return { ok: false, status: '情報不足',
    diagnostic: unnamedCardsDiagnostic(state, [id], path) } as const;
}

/** 選択した参照が複数とも不明なら、確定が必要な記録をまとめて示す。 */
export function checkRecordedReferences(state: GameState, ids: readonly InstanceId[],
  path: readonly (string | number)[] = []): OperationFailure | undefined {
  if (!ids.length) return;
  const originals = new Set((state.identitySources ?? state.cards).map(card => card.instanceId));
  const unresolved = ids.filter(id => !originals.has(id)
    && resolveRecordedReference(state, id).kind === 'unknown');
  if (unresolved.length) return { ok: false, status: '情報不足',
    diagnostic: unnamedCardsDiagnostic(state, unresolved, path) } as const;
}

/** 個体への操作には、確定した枠の現在のカードを渡す。 */
export function resolveOperationCard(state: GameState, id: InstanceId, evaluator: string,
  path: readonly (string | number)[] = []) {
  if (!isEvaluatorAtLeast(evaluator, '7')) {
    return { ok: true, card: state.cards.find(card => card.instanceId === id) } as const;
  }
  const reference = resolveRecordedReference(state, id);
  if (reference.kind === 'unknown') return refuseUnresolvedReference(state, id, path);
  const card = reference.slots.length === 1 ? state.cards[reference.slots[0]] : undefined;
  return { ok: true, card } as const;
}

function areExchangeable(state: GameState,
  original: Pick<GameState['cards'][number], 'instanceId' | 'identity' | 'owner'>,
  previous: readonly InstanceId[]) {
  const protectedIds = collectReferencedInstances(state, true);
  if (protectedIds.has(original.instanceId)
    || state.boundChoiceInstances?.includes(original.instanceId)) return false;
  const sources = state.identitySources ?? state.cards;
  return !sources.some(card => card.instanceId !== original.instanceId
    && !previous.includes(card.instanceId)
    && card.owner === original.owner && matchesRecord(card.identity, original.identity)
    && (protectedIds.has(card.instanceId)
      || state.boundChoiceInstances?.includes(card.instanceId)));
}

/** 確認した参照で枠を動かせるよう、現在の枠名と元個体を対応付ける。 */
export function bindRecordedSlot(state: GameState, source: LocatedCard) {
  const { instanceId, location } = source;
  const reference = resolveRecordedReference(state, instanceId);
  if (reference.kind === 'unknown') return refuseUnresolvedReference(state, instanceId, ['card']);
  const matching = reference.slots.filter(i => matchesLocation(state.cards[i].location, location));
  const position = matching.find(i => state.cards[i].instanceId === instanceId) ?? matching[0];
  if (position === undefined) {
    return failOperation('instance-not-in-origin', instanceId, ['card', 'location']);
  }
  if (state.cards[position].instanceId === instanceId
    && (matching.length === 1 || reference.kind !== 'original')) return;
  const previous = state.cards;
  const domains = previous.map(getRecordedOriginals);
  const original = reference.kind === 'original';
  if (original && domains[position].includes(instanceId)) domains[position] = [instanceId];
  if (original) {
    const previousDomain = getRecordedOriginals(previous[position]);
    for (const index of matching) {
      if (index === position) continue;
      domains[index] = [...new Set([...domains[index], ...previousDomain])];
    }
  }
  const affected = original ? matching : [position];
  const aliases = [...new Set(affected.flatMap(index => getSlotResultIds(state, previous[index])))];
  const references = new Map(affected.map(index => [index, aliases]));
  updateRecordedCards(state, domains, new Map([[position, instanceId]]), references);
  if (location.zone === 'deck') refreshRecordedOrder(state, location.player, previous);
}
