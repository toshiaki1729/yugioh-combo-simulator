import type { Catalog } from '../catalog/definitions';
import type { InstanceId, NodeId, Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import { observeRecordedReferences } from '../state/recordedReferenceUses';
import type { Diagnostic } from '../judgment/judgment';
import { getLayouts, projectOrders, updateLayoutDeck } from '../state/identityLayouts';
import { mayOccupySlot } from '../state/layoutBounds';
import { getTopCandidates, readKnownOrder } from '../state/retainDeckOrder';
import { getRecordedCandidates } from '../state/resultOwners';
import type { Location } from '../state/cards';
import type { CardOutcome, RecordedOperation } from './operations';
import { chooseInstance } from './chooseInstance';
import { nameSelectedSlot } from './deckOrder';
import { failDeckOperation, failOperation } from './operationMessages';
import { relocateCard } from './relocateCard';
import { hasRecordedInstance, introduceCard } from '../state/introduceCard';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast, usesResponseRules }
  from '../history/history';
import { takeRecordedTop } from './recordedDeckOperations';
import { refreshRecordedOrder } from '../state/recordedCards';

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
  actor: Player, evaluator: string) {
  const { player } = op;
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const result = takeRecordedTop(state, player, outcome);
    if ('diagnostic' in result) return result;
    return moveDeckTop(state, op, result.card, catalog, actor, evaluator);
  }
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
  return moveDeckTop(state, op, state.cards[slot], catalog, actor, evaluator);
}

/** デッキの上から取る個体の移動先と理由を求める。 */
export function getDeckTopMove(op: Pick<Take, 'kind' | 'player'> & { face?: 'up' | 'down' },
  card: GameState['cards'][number]) {
  let to: Location = { zone: 'hand', player: op.player };
  if (op.kind === 'banishTop') {
    to = { zone: 'banished', player: card.owner, face: op.face ?? 'up' };
  }
  const reason = op.kind === 'draw' ? 'addToHand' as const : 'banish' as const;
  return { to, reason };
}

function moveDeckTop(state: GameState, op: Take, card: GameState['cards'][number],
  catalog: Catalog, actor: Player, evaluator: string) {
  const { to, reason } = getDeckTopMove(op, card);
  return relocateCard(state, card, to, reason, catalog,
    { cause: 'effect', isDeckTop: true, actor, evaluator });
}

function takeUnregisteredDraw(state: GameState, operation: Take, result: CardOutcome,
  catalog: Catalog, actor: Player, evaluator: string) {
  const { player } = operation;
  if (result.kind !== 'unknown' || result.candidates.length
    || (result.owner && result.owner !== player)) {
    return failDeckOperation('deck-size-unknown', player);
  }
  if (hasRecordedInstance(state, result.resultId)) {
    return failOperation('result-id-used', result.resultId);
  }
  // 戻した既知のカードも抽選に残す。先頭が確定済みなら無名の候補は足さない。
  if (!readKnownOrder(state, player, 'actual').knownTop.length) {
    let instanceId: InstanceId = `instance:unregistered:${result.resultId}`;
    while (hasRecordedInstance(state, instanceId)) instanceId = `${instanceId}:`;
    introduceCard(state, { instanceId, owner: player, identity: { kind: 'anonymous',
      attributes: {} }, location: { zone: 'deck', player } }, []);
    if (isEvaluatorAtLeast(evaluator, '7')) refreshRecordedOrder(state, player);
    else {
      updateLayoutDeck(state, player, state.cards.length - 1, true);
      projectOrders(state, player);
    }
  }
  const candidates = state.cards.filter(card => card.location.zone === 'deck'
    && card.location.player === player).map(card => card.instanceId);
  const failure = takeOne(state, operation, { ...result, candidates }, catalog, actor, evaluator);
  if (!failure && isEvaluatorAtLeast(evaluator, '7')) {
    state.cards = state.cards.map(card => card.instanceId === result.resultId
      ? { ...card, countsOnly: true } : card);
  }
  return failure;
}

function takeResults(state: GameState, operation: Take, catalog: Catalog, actor: Player,
  evaluator: string, nodeId?: NodeId, path: Diagnostic['path'] = []) {
  const { results, player } = operation;
  const count = state.players[player].remainingDeckCount;
  if (count === null && (player !== 'opponent' || operation.kind !== 'draw'
    || !usesResponseRules(evaluator))) return failDeckOperation('deck-size-unknown', player);
  if (!results.length || (count !== null && results.length > count)) {
    return failOperation('deck-count-invalid', String(count), ['results']);
  }
  for (const [index, outcome] of results.entries()) {
    observeRecordedReferences(state, outcome, [...path, 'results', index]);
    const failure = count === null
      ? takeUnregisteredDraw(state, operation, outcome, catalog, actor, evaluator)
      : takeOne(state, operation, outcome, catalog, actor, evaluator);
    if (failure) {
      const path = ['results', index, ...failure.diagnostic.path];
      return { ...failure, diagnostic: { ...failure.diagnostic, path } };
    }
  }
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const action = { kind: operation.kind, player,
      ...(nodeId && { nodeId }),
      results: results.map(result => result.kind === 'unknown' ? result.resultId : null) };
    state.recordedDeckActions = [...state.recordedDeckActions ?? [], action];
  }
}

/** 記録した結果を順に手札へ移す。 */
export function applyDraw(
  state: GameState, operation: Extract<Take, { kind: 'draw' }>, catalog: Catalog,
  actor: Player = operation.player, evaluator = CURRENT_EVALUATOR_VERSION, nodeId?: NodeId,
  path?: Diagnostic['path'],
) {
  return takeResults(state, operation, catalog, actor, evaluator, nodeId, path);
}

/** 裏側除外も、その手順でデッキを離れた個体として残す。 */
export function applyBanishTop(
  state: GameState, operation: Extract<Take, { kind: 'banishTop' }>, catalog: Catalog,
  actor: Player = operation.player, evaluator = CURRENT_EVALUATOR_VERSION, nodeId?: NodeId,
  path?: Diagnostic['path'],
) {
  return takeResults(state, operation, catalog, actor, evaluator, nodeId, path);
}
