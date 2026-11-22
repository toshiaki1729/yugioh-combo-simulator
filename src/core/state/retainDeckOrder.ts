import type { Player } from '../identifiers';
import type { DeckKnowledge } from '../operations/operations';
import type { GameState } from './gameState';
import type { View } from './identityLayouts';
import type { LayoutObservation } from './layoutBounds';

/** 再生用の順序と、各プレイヤーが知っている順序を取り違えないようにする。 */
export function readKnownOrder(state: GameState, player: Player, view: View) {
  const owner = state.players[player];
  if (view === 'actual') return owner.recordedDeckOrder ?? owner.deckKnowledgeByViewer.self;
  return owner.deckKnowledgeByViewer[view];
}

/** 先頭が未確定なら順不同の部分から取り、そこが尽きたら既知の末尾から取る。 */
export function getTopCandidates<T>(order: Record<keyof DeckKnowledge, readonly T[]>) {
  if (order.knownTop.length) return order.knownTop.slice(0, 1);
  return order.unordered.length ? order.unordered : order.knownBottom.slice(0, 1);
}

/** どの候補を選んでも位置が定まる先頭・末尾だけを、現在の枠名で書き戻す。 */
export function retainDeckEnds(
  state: GameState, player: Player, view: View, previous = state.cards, change?: LayoutObservation,
) {
  const order = readKnownOrder(state, player, view);
  const indices = new Map(previous.map((card, i) => [card.instanceId, i]));
  const slots = change?.slots;
  const target = change?.target;
  function mapEnd(ids: typeof order.knownTop) {
    const result: typeof state.cards[number]['instanceId'][] = [];
    for (const id of ids) {
      let slot = indices.get(id);
      if (slot === undefined) break;
      if (target !== undefined && slots?.length && (slot === target || slots.includes(slot))) {
        if (slots.length > 1) break;
        slot = slot === target ? slots[0] : target;
      }
      const card = state.cards[slot];
      if (card.location.zone !== 'deck' || card.location.player !== player) break;
      result.push(card.instanceId);
    }
    return result;
  }
  return { knownTop: mapEnd(order.knownTop),
    knownBottom: mapEnd([...order.knownBottom].reverse()).reverse() };
}
