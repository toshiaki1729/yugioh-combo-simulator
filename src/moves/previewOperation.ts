import { applyOperation, checkActivationTargets, checkReservedCost, CURRENT_EVALUATOR_VERSION,
  getConfirmedSetViewer, type ClauseOutcome, type EffectClause } from '../core';
import { stopDraft } from './draftQuestions';
import type { EffectFrame } from './effectCandidates';

/** 節の途中でも、次の質問には直前の操作を反映した盤面を渡す。 */
export function* previewOperation(frame: EffectFrame,
  operation: ClauseOutcome['operations'][number], entry?: EffectClause) {
  if (entry && frame.activation.length) {
    const issue = checkActivationTargets(frame.activation, frame.effect, entry, operation,
      frame.step.id, ['clauses', entry.key, 'operations'], frame.preceding);
    if (issue && issue.status !== '情報不足') return yield* stopDraft(issue.diagnostic);
  }
  const state = { ...frame.state, players: { ...frame.state.players } };
  const action = entry?.capability === 'supported' && entry.action;
  const context = { nodeId: frame.step.id, actor: frame.actor, phase: frame.phase,
    grantsSetTurnActivation: !!action && action.kind === 'move' && action.grantsSetTurnActivation,
    confirmedViewer: getConfirmedSetViewer(operation, frame.preceding, CURRENT_EVALUATOR_VERSION) };
  const issue = checkReservedCost(state, operation, frame.link)
    ?? applyOperation(state, operation, frame.session.catalog, frame.link, context,
      frame.session.state.cards);
  if (issue) return yield* stopDraft({ ...issue.diagnostic, status: issue.status });
  frame.state = state;
  frame.operations.push(operation);
}
