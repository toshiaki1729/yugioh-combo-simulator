import type { InstanceId, Player } from '../identifiers';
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

type StateCard = GameState['cards'][number];

/** 一つの公開先の観測によって、他方の候補を狭めない。 */
export function observeInstances(
  state: GameState, card: StateCard, observed: readonly InstanceId[], viewers: readonly Player[],
) {
  const index = state.cards.indexOf(card);
  return changeLayouts(state, (layout, view) => {
    if (view !== 'actual' && !viewers.includes(view)) return [layout];
    const domains = [...layout.domains];
    domains[index] = domains[index].filter(id => observed.includes(id));
    return [{ ...layout, domains }];
  }, view => view === 'actual' || viewers.includes(view) ? { target: index, observed } : undefined);
}

/** 所在と個体の両方に合う枠を選び、以前の結果 ID による参照も解決する。 */
export function selectLocatedInstance(
  state: GameState, source: LocatedCard, viewers: readonly Player[],
) {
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
  state: GameState, operation: Extract<RecordedOperation, { kind: 'reveal' }>, _evaluator: string,
) {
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
