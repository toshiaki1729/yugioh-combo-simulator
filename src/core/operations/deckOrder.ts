import type { InstanceId, Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import { getLayouts, projectOrders } from '../state/identityLayouts';
import { compareRecordedReferences } from '../state/recordedCards';
import { isEvaluatorAtLeast } from '../history/history';

/** 抽選結果と元の個体の別名は、割り当て上で同じ枠を指す場合にだけ照合する。 */
export function areInstanceAliases(state: GameState, left: InstanceId, right: InstanceId,
  evaluator: string) {
  if (isEvaluatorAtLeast(evaluator, '7')) {
    return compareRecordedReferences(state, left, right) === 'same';
  }
  const layouts = getLayouts(state, 'actual');
  return layouts.length > 0 && layouts.every(layout => layout.bindings.some((aliases, slot) => {
    const candidates = layout.domains[slot];
    const original = candidates.length === 1 ? candidates[0] : undefined;
    return (left === original || aliases.includes(left))
      && (right === original || aliases.includes(right));
  }));
}

/** 盤面を指す結果 ID と、正体が未確定なデッキの枠の表示用 ID を区別する。 */
export function nameSelectedSlot(state: GameState, slot: number, id: InstanceId,
  affected: readonly number[], player?: Player) {
  const layouts = getLayouts(state, 'actual');
  const issued = new Set(layouts.flatMap(layout => layout.bindings.flat()));
  const originals = new Set(state.identitySources?.map(source => source.instanceId));
  const used = new Set([...issued, ...originals, ...state.cards.map(card => card.instanceId), id]);
  const previous = state.cards;
  state.cards = state.cards.map((card, i) => {
    if (i === slot) return { ...card, instanceId: id };
    const old = card.instanceId;
    // 検証用の一案だけを見て、入れ替わったかもしれない枠に以前の結果名を残さない。
    const mayHaveMoved = state.limitedViews?.includes('actual') && affected.includes(i);
    const isBound = issued.has(old) && !mayHaveMoved
      && layouts.every(layout => layout.bindings[i].includes(old));
    const isOriginal = card.possibleInstances?.actual.every(candidate => candidate === old);
    const isSlot = !issued.has(old) && !originals.has(old);
    if (old !== id && (isBound || isOriginal || isSlot)) return card;
    let handle: InstanceId = `instance:slot:${JSON.stringify([id, i])}`;
    while (used.has(handle)) handle = `${handle}:`;
    used.add(handle);
    return { ...card, instanceId: handle };
  });
  if (player) projectOrders(state, player, previous);
}
