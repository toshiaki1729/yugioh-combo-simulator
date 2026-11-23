import type { Catalog } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import { getLayouts } from '../state/identityLayouts';
import { mayOccupySlot } from '../state/layoutBounds';
import { getTopCandidates, readKnownOrder } from '../state/retainDeckOrder';
import { getRecordedCandidates } from '../state/resultOwners';
import type { Location } from '../state/cards';
import type { CardOutcome, RecordedOperation } from './operations';
import { chooseInstance } from './chooseInstance';
import { nameSelectedSlot } from './deckOrder';
import { failDeckOperation, failOperation } from './operationMessages';
import { relocateCard } from './relocateCard';

type Take = Extract<RecordedOperation, { kind: 'draw' | 'banishTop' }>;

function permitsRecordedTop(state: GameState, player: Player, ids: readonly InstanceId[],
  deck: readonly number[]) {
  const order = readKnownOrder(state, player, 'actual');
  if (!order.knownTop.length && !order.knownBottom.length) return true;
  const top = getTopCandidates(order);
  const slots = deck.filter(i => top.includes(state.cards[i].instanceId));
  const inventory = new Set([...order.knownTop, ...order.unordered, ...order.knownBottom]);
  return ids.some(id => {
    if (inventory.has(id) && !top.includes(id)) return false;
    const candidates = getRecordedCandidates(state, [id], true);
    return candidates ? candidates.some(candidate => mayOccupySlot(state, candidate, slots))
      : mayOccupySlot(state, id, slots);
  });
}

function failMissingOutcome(state: GameState, player: Player, ids: readonly InstanceId[],
  resultId: InstanceId, slots: readonly number[], owner?: Player) {
  if (!state.limitedViews?.includes('actual')) {
    return failOperation('deck-outcome-invalid', resultId);
  }
  const candidates = owner && getRecordedCandidates(state, ids, true);
  const permitsOwner = !candidates || state.identitySources?.some(card =>
    card.owner === owner && candidates.includes(card.instanceId));
  const uncertain = permitsOwner && ids.every(id => mayOccupySlot(state, id, slots))
    && permitsRecordedTop(state, player, ids, slots);
  return failOperation(uncertain ? 'layout-history-unknown' : 'deck-outcome-invalid', resultId);
}

function takeOne(state: GameState, op: Take, outcome: CardOutcome, catalog: Catalog,
  actor: Player) {
  const { player } = op;
  const ids = outcome.kind === 'unknown' ? outcome.candidates : [outcome.instanceId];
  const id = outcome.kind === 'unknown' ? outcome.resultId : outcome.instanceId;
  const owner = outcome.kind === 'unknown' ? outcome.owner : undefined;
  const layouts = getLayouts(state, 'actual');
  const slots = state.cards.flatMap((card, i) =>
    card.location.zone === 'deck' && card.location.player === player ? [i] : []);
  const existing = state.cards.findIndex(card => card.instanceId === id);
  if (outcome.kind === 'unknown' && (existing >= 0 || layouts.some(layout =>
    [...layout.domains, ...layout.bindings].some(row => row.includes(id))))) {
    return failOperation('result-id-used', id);
  }
  const available = new Set(layouts.flatMap(layout => slots.flatMap(i =>
    [...layout.domains[i], ...layout.bindings[i], state.cards[i].instanceId])));
  if (new Set(ids).size !== ids.length) return failOperation('deck-outcome-invalid', id);
  if (ids.some(candidate => !available.has(candidate))) {
    return failMissingOutcome(state, player, ids, id, slots, owner);
  }
  const isPublic = op.kind === 'banishTop' && op.face === 'up';
  const viewers: Player[] = op.kind === 'draw' ? [player] : [];
  if (isPublic) viewers.push('self', 'opponent');
  const visibleToOwner = op.kind === 'banishTop' && op.face === 'down';
  const resultId = outcome.kind === 'unknown' ? id : undefined;
  const selection = { slots, player, top: true, ids, viewers, resultId, owner, visibleToOwner };
  const slot = chooseInstance(state, selection, existing);
  if (slot === undefined) return failMissingOutcome(state, player, ids, id, slots, owner);
  nameSelectedSlot(state, slot, id, slots, player);
  const card = state.cards[slot];
  let to: Location = { zone: 'hand', player };
  if (op.kind === 'banishTop') {
    to = { zone: 'banished', player: card.owner, face: op.face };
  }
  const reason = op.kind === 'draw' ? 'addToHand' : 'banish';
  return relocateCard(state, card, to, reason, catalog,
    { cause: 'effect', isDeckTop: true, actor });
}

function takeResults(state: GameState, operation: Take, catalog: Catalog, actor: Player) {
  const { results, player } = operation;
  const count = state.players[player].remainingDeckCount;
  if (count === null) return failDeckOperation('deck-size-unknown', player);
  if (!results.length || results.length > count) {
    return failOperation('deck-count-invalid', String(count), ['results']);
  }
  for (const [index, outcome] of results.entries()) {
    const failure = takeOne(state, operation, outcome, catalog, actor);
    if (failure) {
      const path = ['results', index, ...failure.diagnostic.path];
      return { ...failure, diagnostic: { ...failure.diagnostic, path } };
    }
  }
}

/** 記録した結果を順に手札へ移す。 */
export function applyDraw(
  state: GameState, operation: Extract<Take, { kind: 'draw' }>, catalog: Catalog,
  actor: Player = operation.player,
) {
  return takeResults(state, operation, catalog, actor);
}

/** 裏側除外も、その手順でデッキを離れた個体として残す。 */
export function applyBanishTop(
  state: GameState, operation: Extract<Take, { kind: 'banishTop' }>, catalog: Catalog,
  actor: Player = operation.player,
) {
  return takeResults(state, operation, catalog, actor);
}
