import { getCandidates, getLayouts, getTopCandidates, readKnownOrder, type CardOutcome,
  type ClauseAction, type ClauseOutcome, type InstanceId } from '../core';
import { moveMessages } from './moveMessages';
import { pickFace, readSide } from './draftPlacement';
import { draftProblem, pick, pickOriginalCard, stopDraft } from './draftQuestions';
import type { DraftFrame, Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';
import { applyPreviewOperation } from './previewOperation';

/** デッキの先頭にあり得る個体から、一枚分の結果を指定する。 */
export function* pickDeckResult(frame: DraftFrame & Pick<EffectFrame, 'actor' | 'step'>,
  kind: 'draw' | 'banishTop',
  bound?: readonly InstanceId[], player = frame.actor): Walk<CardOutcome> {
  const state = frame.state;
  if (kind === 'draw' && player === 'opponent' && state.players[player].remainingDeckCount === null
    && !bound) {
    return { kind: 'unknown', resultId: frame.step.nextId('instance'), candidates: [] };
  }
  let candidates: readonly InstanceId[];
  if (state.limitedViews?.includes('actual')) {
    const top = getTopCandidates(readKnownOrder(state, player, 'actual'));
    candidates = state.cards.filter(card => top.includes(card.instanceId))
      .flatMap(card => getCandidates(card, 'actual'));
  } else {
    const layouts = getLayouts(state, 'actual');
    candidates = layouts.flatMap(layout => getTopCandidates(layout.orders[player])
      .flatMap(slot => layout.domains[slot]));
  }
  const ids = [...new Set(candidates)].filter(id => !bound || bound.includes(id));
  if (!ids.length) return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
  const [mode] = yield* pick(frame, 'drawMode', [
    { id: 'specified', label: moveMessages.drawMode[kind] },
    { id: 'unknown', label: moveMessages.drawMode.unknown },
  ]);
  let result: CardOutcome;
  if (mode.id === 'unknown') {
    result = { kind: 'unknown', resultId: frame.step.nextId('instance'), candidates: ids };
  } else {
    const instanceId = yield* pickOriginalCard(frame, 'drawCard', ids);
    result = { kind: 'specified', instanceId };
  }
  return result;
}

/** 一枚ごとに残りの候補を更新し、一つの抽選操作にまとめる。 */
export function* buildDeckTop(frame: EffectFrame,
  action: Extract<ClauseAction, { kind: 'draw' | 'banishTop' }>, bound?: readonly InstanceId[]
): Walk<ClauseOutcome['operations']> {
  const results: CardOutcome[] = [];
  const player = action.kind === 'draw' ? readSide(frame.actor, action.recipient) : frame.actor;
  const face = action.kind === 'banishTop' ? yield* pickFace(frame) : undefined;
  const previous = frame.state;
  for (let i = 0; i < action.count; i++) {
    const result = yield* pickDeckResult(frame, action.kind, bound, player);
    results.push(result);
    const one = action.kind === 'draw' ? { kind: action.kind, player, results: [result] }
      : { kind: action.kind, face: face!, player, results: [result] };
    yield* applyPreviewOperation(frame, one);
  }
  // 一枚ずつの仮適用を戻し、呼び出し側で全結果を一操作として適用する。
  frame.state = previous;
  frame.operations.splice(frame.operations.length - results.length);
  return action.kind === 'draw' ? [{ kind: action.kind, player, results }]
    : [{ kind: action.kind, player, face: face!, results }];
}
