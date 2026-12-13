import type { InstanceId, Player } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import type { GameState, IdentityLayout } from '../state/gameState';
import { changeLayouts, getLayouts } from '../state/identityLayouts';
import { matchesLocation } from '../state/locations';
import { mayOccupySlot } from '../state/layoutBounds';
import { recordResultOwner } from '../state/resultOwners';
import type { LocatedCard } from '../state/cards';
import type { RecordedOperation } from './operations';
import { nameSelectedSlot } from './deckOrder';
import { chooseInstance } from './chooseInstance';
import { failOperation } from './operationMessages';
import { bindRecordedSlot, checkRecordedSelection, refuseUnresolvedReference }
  from '../state/recordedSelection';
import { getRecordedOriginals, resolveRecordedReference, updateRecordedCards }
  from '../state/recordedCards';
import { isEvaluatorAtLeast } from '../history/history';

type StateCard = GameState['cards'][number];

/** 一つの公開先の観測によって、他方の候補を狭めない。 */
export function observeInstances(
  state: GameState, card: StateCard, observed: readonly InstanceId[], viewers: readonly Player[],
  evaluator = '6',
) {
  const index = state.cards.indexOf(card);
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const domains = state.cards.map(getRecordedOriginals);
    domains[index] = domains[index].filter(id => observed.includes(id));
    if (!domains[index].length) return false;
    updateRecordedCards(state, domains);
    return true;
  }
  return changeLayouts(state, (layout, view) => {
    if (view !== 'actual' && !viewers.includes(view)) return [layout];
    const domains = [...layout.domains];
    domains[index] = domains[index].filter(id => observed.includes(id));
    return [{ ...layout, domains }];
  }, view => view === 'actual' || viewers.includes(view) ? { target: index, observed } : undefined);
}

/** 所在と個体の両方に合う枠を選び、以前の結果 ID による参照も解決する。 */
export function selectLocatedInstance(
  state: GameState, source: LocatedCard, viewers: readonly Player[], evaluator = '6',
) {
  if (isEvaluatorAtLeast(evaluator, '7')) return bindRecordedSlot(state, source);
  const { instanceId, location } = source;
  const slots = state.cards.flatMap((card, i) =>
    matchesLocation(card.location, location) ? [i] : []);
  const existing = state.cards.findIndex(card => card.instanceId === instanceId);
  const player = location.zone === 'deck' ? location.player : undefined;
  if (!player && !state.layouts) return;
  const recorded = state.cards[existing];
  const isOriginal = state.identitySources?.some(card => card.instanceId === instanceId);
  const mayBeAnother = state.limitedViews?.includes('actual') && isOriginal
    && recorded?.possibleInstances?.actual.some(id => id !== instanceId);
  const needsOwner = recorded?.owner === null
    && state.resultOwners?.some(entry => entry.resultId === instanceId);
  if (!player && !mayBeAnother && !needsOwner && slots.includes(existing)
    && getLayouts(state, 'actual').every(layout =>
    layout.bindings[existing].includes(instanceId) || (layout.domains[existing].length === 1
      && layout.domains[existing][0] === instanceId))) return;
  const slot = chooseInstance(state, { slots, player, ids: [instanceId], viewers }, existing);
  if (slot === undefined) {
    if (state.limitedViews?.includes('actual') && mayOccupySlot(state, instanceId, slots)) {
      return failOperation('layout-history-unknown', instanceId);
    }
    return failOperation('instance-not-in-origin', instanceId, ['card', 'location']);
  }
  nameSelectedSlot(state, slot, instanceId, slots, player);
}

/** 公開された元の個体・結果 ID・所在を同じ割り当ての中で照合する。 */
export function applyReveal(
  state: GameState, operation: Extract<RecordedOperation, { kind: 'reveal' }>, evaluator: string,
  catalog: Catalog,
) {
  if (isEvaluatorAtLeast(evaluator, '7')) {
    return revealRecordedCard(state, operation, evaluator, catalog);
  }
  const { card, toPlayer, observedInstanceId } = operation;
  const { instanceId, location } = card;
  const sources = state.identitySources ?? state.cards;
  const original = sources.some(entry => entry.instanceId === instanceId);
  const slots = state.cards.flatMap((entry, i) => {
    const from = entry.location;
    const unknownOwner = from.zone === 'banished' && from.player === null
      && location.zone === 'banished' && from.face === location.face;
    return matchesLocation(from, location) || unknownOwner ? [i] : [];
  });
  function candidates(layout: IdentityLayout, i: number) {
    const row = layout.domains[i];
    const issued = layout.bindings.some(ids => ids.includes(instanceId));
    if (issued && !layout.bindings[i].includes(instanceId)) return [];
    if (!original && !issued && state.cards[i].instanceId !== instanceId) return [];
    return row.filter(id => (!original || id === instanceId) && (location.zone !== 'banished'
      || !location.player
      || sources.find(entry => entry.instanceId === id)?.owner === location.player));
  }
  const actual = getLayouts(state, 'actual');
  const possible = slots.filter(i => actual.some(layout => candidates(layout, i).length));
  const limited = state.limitedViews?.includes('actual');
  if (!possible.length && limited && mayOccupySlot(state, instanceId, slots)) {
    return failOperation('layout-history-unknown', instanceId);
  }
  if (!possible.length) return failOperation('instance-not-in-origin', instanceId);
  const ids = new Set(actual.flatMap(layout => possible.flatMap(i => candidates(layout, i))));
  if (limited && !original && !observedInstanceId) {
    for (const i of slots) {
      for (const id of state.cards[i].possibleInstances!.actual) ids.add(id);
    }
  }
  if (!observedInstanceId && ids.size !== 1) {
    return failOperation('observation-missing', instanceId, ['observedInstanceId']);
  }
  const observed = observedInstanceId ?? [...ids][0];
  const direct = state.cards.findIndex(entry => entry.instanceId === instanceId);
  const visible = (view: 'actual' | Player) => view === 'actual' || view === toPlayer
    || (limited ? slots : possible).every(i => state.cards[i].knownTo.includes(view));
  const ok = changeLayouts(state, function* (layout, view) {
    if (!visible(view)) {
      yield layout;
      return;
    }
    const isDirect = !limited && original && possible.length === 1 && possible[0] === direct;
    const positions = isDirect ? [direct] : slots;
    for (const i of positions) {
      if (!candidates(layout, i).includes(observed)) continue;
      const domains = [...layout.domains];
      domains[i] = [observed];
      yield { ...layout, domains };
    }
  }, view => visible(view) ? { revealed: { id: observed, slots } } : undefined);
  if (!ok && limited && (!original || instanceId === observed)
    && mayOccupySlot(state, observed, slots)) {
    return failOperation('layout-history-unknown', instanceId, ['observedInstanceId']);
  }
  if (!ok) return failOperation('observation-invalid', instanceId, ['observedInstanceId']);
  recordResultOwner(state, instanceId, sources.find(entry => entry.instanceId === observed)?.owner);
  state.cards = state.cards.map((entry, i) => !limited && possible.length === 1 && possible[0] === i
    && !entry.knownTo.includes(toPlayer) ? { ...entry, knownTo: [...entry.knownTo, toPlayer] }
    : entry);
}

function resolveObservation(state: GameState, source: InstanceId, slots: readonly number[],
  observedId: InstanceId | undefined, isOriginal: boolean) {
  if (!observedId) return { ok: true, id: undefined } as const;
  const path = ['observedInstanceId'];
  const observed = resolveRecordedReference(state, observedId);
  if (observed.kind === 'unknown' && !observed.slots.length) {
    return refuseUnresolvedReference(state, observedId, path);
  }
  const possible = isOriginal ? [source]
    : slots.flatMap(index => getRecordedOriginals(state.cards[index]));
  if (!observed.originals?.some(id => possible.includes(id))) {
    return failOperation('observation-invalid', source, path);
  }
  if (observed.kind === 'unknown' || observed.originals.length !== 1) {
    return refuseUnresolvedReference(state, observedId, path);
  }
  return { ok: true, id: observed.originals[0] } as const;
}

function revealRecordedCard(state: GameState,
  operation: Extract<RecordedOperation, { kind: 'reveal' }>, evaluator: string, catalog: Catalog) {
  const { card, observedInstanceId, toPlayer } = operation;
  const reference = resolveRecordedReference(state, card.instanceId);
  if (reference.kind === 'unknown' && !reference.slots.length) {
    return refuseUnresolvedReference(state, card.instanceId, ['card']);
  }
  const slots = reference.slots.filter(index => {
    const from = state.cards[index].location;
    return matchesLocation(from, card.location) || (from.zone === 'banished' && from.player === null
      && card.location.zone === 'banished' && from.face === card.location.face);
  });
  if (!slots.length) return failOperation('instance-not-in-origin', card.instanceId);
  const observation = resolveObservation(state, card.instanceId, slots, observedInstanceId,
    reference.kind === 'original');
  if (!observation.ok) return observation;
  const isNamedOriginal = (state.identitySources ?? state.cards).some(original =>
    original.instanceId === card.instanceId && original.identity.kind === 'known');
  if (isNamedOriginal) {
    const selection = observation.id ? undefined
      : checkRecordedSelection(state, card, catalog, [], evaluator);
    const issue = selection ?? bindRecordedSlot(state, card);
    if (issue) return issue;
    const index = state.cards.findIndex(entry => entry.instanceId === card.instanceId);
    if (!observeInstances(state, state.cards[index], [card.instanceId], [toPlayer], evaluator)) {
      return failOperation('observation-invalid', card.instanceId, ['observedInstanceId']);
    }
    state.cards = state.cards.map((entry, slot) => slot === index
      ? { ...entry, knownTo: [...new Set([...entry.knownTo, toPlayer])] } : entry);
    return;
  }
  if (reference.kind === 'unknown') {
    return refuseUnresolvedReference(state, card.instanceId, ['card']);
  }
  if (slots.length !== 1) {
    return failOperation('observation-missing', card.instanceId, ['observedInstanceId']);
  }
  const observed = state.cards[slots[0]];
  const candidates = getRecordedOriginals(observed);
  const id = observation.id ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!id) return failOperation('observation-missing', card.instanceId, ['observedInstanceId']);
  if (!candidates.includes(id)) {
    return failOperation('observation-invalid', card.instanceId, ['observedInstanceId']);
  }
  if (card.location.zone === 'banished' && card.location.player
    && !(state.identitySources ?? state.cards).some(row => row.instanceId === id
      && row.owner === (card.location as { player: Player }).player)) {
    return failOperation('observation-invalid', card.instanceId, ['observedInstanceId']);
  }
  if (!observeInstances(state, observed, [id], [toPlayer], evaluator)) {
    return failOperation('observation-invalid', card.instanceId, ['observedInstanceId']);
  }
  state.cards = state.cards.map((entry, index) => index === slots[0]
    ? { ...entry, knownTo: [...new Set([...entry.knownTo, toPlayer])] } : entry);
}
