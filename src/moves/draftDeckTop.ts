import { getCandidates, getLayouts, getTopCandidates, readKnownOrder, type CardOutcome,
  type ClauseAction, type ClauseOutcome, type InstanceId } from '../core';
import { moveMessages } from './moveMessages';
import { getBoardCardName } from './board';
import { pickFace } from './draftPlacement';
import { draftProblem, pick, stopDraft } from './draftQuestions';
import type { Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';
import { applyPreviewOperation } from './previewOperation';

/** 一枚ごとに残りの候補を更新し、一つの抽選操作にまとめる。 */
export function* buildDeckTop(frame: EffectFrame,
  action: Extract<ClauseAction, { kind: 'draw' | 'banishTop' }>, bound?: readonly InstanceId[]
): Walk<ClauseOutcome['operations']> {
  const results: CardOutcome[] = [];
  const player = frame.actor;
  const face = action.kind === 'banishTop' ? yield* pickFace(frame) : undefined;
  const previous = frame.state;
  for (let i = 0; i < action.count; i++) {
    const state = frame.state;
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
      { id: 'specified', label: moveMessages.drawMode[action.kind] },
      { id: 'unknown', label: moveMessages.drawMode.unknown },
    ]);
    let result: CardOutcome;
    if (mode.id === 'unknown') {
      result = { kind: 'unknown', resultId: frame.step.nextId('instance'), candidates: ids };
    } else {
      const originals = state.identitySources ?? state.cards;
      const rows = ids.map(id => ({ id, label: getBoardCardName(frame.session,
        originals.find(row => row.instanceId === id)!.identity) }));
      const [selected] = yield* pick(frame, 'drawCard', rows);
      result = { kind: 'specified', instanceId: selected.id };
    }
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
