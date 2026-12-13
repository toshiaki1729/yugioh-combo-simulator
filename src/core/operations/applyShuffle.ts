import type { GameState } from '../state/gameState';
import { changeLayouts, projectOrders } from '../state/identityLayouts';
import { mayOccupySlot } from '../state/layoutBounds';
import { getRecordedCandidates, recordResultOwner } from '../state/resultOwners';
import { chooseInLayout } from './chooseInstance';
import type { RecordedOperation } from './operations';
import { failDeckOperation, failOperation } from './operationMessages';
import { isEvaluatorAtLeast } from '../history/history';
import { shuffleRecordedDeck } from './recordedDeckOperations';

/** 順序不明のシャッフルは現在の中身をそのまま使い、指定順だけを個体と照合する。 */
export function applyShuffle(
  state: GameState, operation: Extract<RecordedOperation, { kind: 'shuffle' }>, evaluator: string,
) {
  if (isEvaluatorAtLeast(evaluator, '7')) return shuffleRecordedDeck(state, operation);
  const { player, order, outcome } = operation;
  const slots = state.cards.flatMap((card, i) =>
    card.location.zone === 'deck' && card.location.player === player ? [i] : []);
  const count = state.players[player].remainingDeckCount;
  if (count === null) return failDeckOperation('deck-size-unknown', player);
  const ids = order ? [...order.knownTop, ...order.unordered, ...order.knownBottom] : [];
  const invalid = () => failDeckOperation('shuffle-order-invalid', player, ['order']);
  if (count !== slots.length || (order && (ids.length !== count || new Set(ids).size !== count))) {
    return invalid();
  }
  if (outcome === 'unknown' && order && (order.knownTop.length || order.knownBottom.length
    || slots.some(i => !ids.includes(state.cards[i].instanceId)))) return invalid();
  if (outcome === 'sampled' && operation.order.unordered.length > 1) return invalid();
  const existing = ids.map(id => slots.find(i => state.cards[i].instanceId === id));
  const free = slots.filter(i => !existing.includes(i));
  const targets = existing.map(i => i ?? free.shift()!);
  const hidden = { knownTop: [], knownBottom: [], unordered: slots };
  const reset = changeLayouts(state, parent =>
    [{ ...parent, orders: { ...parent.orders, [player]: hidden } }]);
  if (!reset) return invalid();
  if (order && outcome !== 'unknown') {
    for (const [index, id] of ids.entries()) {
      const eligible = targets.slice(index);
      const target = targets[index];
      const ok = changeLayouts(state, (layout, view) => view !== 'actual' ? [layout]
        : chooseInLayout(state, layout, view, { slots: eligible, player, ids: [id], viewers: [] },
          target), view => view === 'actual' ? { slots: eligible, target,
        observed: getRecordedCandidates(state, [id], true) } : undefined);
      if (!ok && state.limitedViews?.includes('actual') && mayOccupySlot(state, id, eligible)) {
        return failOperation('layout-history-unknown', id, ['order']);
      }
      if (!ok) return invalid();
      recordResultOwner(state, id, state.cards[target].owner);
    }
    const knownTop = targets.slice(0, order.knownTop.length);
    const middleEnd = knownTop.length + order.unordered.length;
    const recorded = { knownTop, unordered: targets.slice(knownTop.length, middleEnd),
      knownBottom: targets.slice(middleEnd) };
    changeLayouts(state, (parent, view) => view !== 'actual' ? [parent]
      : [{ ...parent, orders: { ...parent.orders, [player]: recorded } }]);
  }
  state.cards = state.cards.map((card, i) => {
    if (!slots.includes(i)) return card;
    const instanceId = outcome === 'unknown' ? card.instanceId : ids[targets.indexOf(i)];
    return { ...card, instanceId, knownTo: [] };
  });
  projectOrders(state, player);
  const owner = state.players[player];
  const privateOrder = { knownTop: [], knownBottom: [],
    unordered: slots.map(i => state.cards[i].instanceId) };
  state.players[player] = { ...owner,
    recordedDeckOrder: outcome === 'unknown' ? privateOrder : order,
    deckKnowledgeByViewer: { self: privateOrder, opponent: privateOrder } };
}
