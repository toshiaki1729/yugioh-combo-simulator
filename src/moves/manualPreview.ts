import { assumeDeckIdentity, confirmOperationOperands, getDeckOperands, applyOperation,
  applyOperations, checkRemainingMaterials, CURRENT_EVALUATOR_VERSION, matchDescribedProcedure,
  type GameState,
  type ClauseOutcome, type EffectClause } from '../core';
import { draftProblem, findDraftCardName, stopDraft } from './draftQuestions';
import type { DraftDiagnostic, Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';
import type { ManualFrame } from './manualOperations';
import { previewOperation } from './previewOperation';

type Operations = ClauseOutcome['operations'];
type Authored = { frame: EffectFrame; entry: EffectClause };

function* checkManualInputs(frame: ManualFrame, operation: Operations[number]) {
  if (operation.kind === 'declareName'
    && findDraftCardName(frame.session, operation.konamiId) === undefined) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const confirmed = confirmOperationOperands(frame.state, operation, frame.session.catalog,
    frame.actor);
  if (!confirmed.ok) return yield* stopDraft({ ...confirmed.diagnostic, status: confirmed.status });
}

/** 手動の操作列を発動前から検証し、手の末尾だけで判定する未完の移動は編集用に残す。 */
function* appendDescribed(frame: ManualFrame, operation: Operations[number]):
  Walk<DraftDiagnostic | undefined> {
  const { step, actor, phase, activationPoint: activation } = frame;
  const described = [...frame.operations, operation];
  const match = phase === 'procedure' && frame.source
    ? matchDescribedProcedure(step.state, frame.session.catalog, actor, frame.source, described)
    : undefined;
  if (match && !match.ok) return yield* stopDraft({ ...match.diagnostic, status: match.status });
  const context = { nodeId: step.id, phase, actor, catalog: frame.session.catalog, activation,
    isPlayerDescribed: true, ...match?.authority };
  const operations = match?.operations ?? described;
  const pendingPremises = new Set(frame.identityPremises);
  function prepare(state: GameState, index: number) {
    const op = operations[index];
    const operands = getDeckOperands(op, true);
    for (const premise of pendingPremises) {
      if (!operands.some(card => card.instanceId === premise.instanceId)) continue;
      const next = assumeDeckIdentity(state, premise, context.catalog);
      if (!next) return { ok: false as const, status: '情報不足' as const,
        diagnostic: draftProblem(frame, 'draft-answer-invalid') };
      Object.assign(state, next);
      pendingPremises.delete(premise);
    }
    const confirmed = confirmOperationOperands(state, op, context.catalog, actor);
    if (!confirmed.ok) return confirmed;
    Object.assign(state, confirmed.value);
  }
  const result = applyOperations(step.state, operations, context, prepare);
  if (result.ok) {
    frame.state = result.value;
    frame.operations.push(operation);
    return;
  }
  const issue = { ...result.diagnostic, status: result.status };
  if (issue.code !== 'material-host-left') return yield* stopDraft(issue);
  // 末尾の検査まで進んだ操作は、移動後の所在を次の操作の候補に使える。
  const state = { ...frame.state, players: { ...frame.state.players } };
  const pending = state.chain?.links.filter(row => row.status !== 'resolved').at(-1)?.link;
  const failure = applyOperation(state, operation, context.catalog, activation?.link ?? pending,
    context, step.state.cards, true, { records: [], phase, evaluator: CURRENT_EVALUATOR_VERSION,
      isPlayerDescribed: true });
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = state;
  frame.operations.push(operation);
  return issue;
}

/** 手動の操作を外すと、その操作で発生した登場時の節も一緒に戻す。 */
export function startManualPreview(frame: ManualFrame, authored?: Authored) {
  const operations: Operations[number][] = [];
  const clause = authored?.frame.clause;
  let incomplete: DraftDiagnostic | undefined;
  function checkpoint() {
    return { state: frame.state, selected: [...frame.selectedInstances],
      premiseCount: frame.identityPremises.length, incomplete,
      count: frame.operations.length, length: operations.length,
      own: clause?.operations.length ?? 0, after: clause?.after.length ?? 0,
      before: clause?.before.length ?? 0 };
  }
  const history = [checkpoint()];
  function restore(index: number) {
    const saved = history[index];
    history.splice(index + 1);
    frame.state = saved.state;
    frame.selectedInstances.clear();
    saved.selected.forEach(id => frame.selectedInstances.add(id));
    frame.identityPremises.length = saved.premiseCount;
    incomplete = saved.incomplete;
    operations.length = saved.length;
    frame.operations.length = saved.count;
    if (clause) {
      clause.operations.length = saved.own;
      clause.after.length = saved.after;
      clause.before.length = saved.before;
    }
  }
  function* append(added: Operations): Walk<void> {
    for (const operation of added) {
      yield* checkManualInputs(frame, operation);
      if (authored) {
        // 登場時の選択やスキップを含む手全体は、節をそろえた後に applyNode で照合する。
        yield* previewOperation(authored.frame, operation, authored.entry);
        const issue = checkRemainingMaterials(frame.state, ['operations'], frame.step.id,
          CURRENT_EVALUATOR_VERSION);
        incomplete = issue && { ...issue.diagnostic, status: issue.status };
      } else incomplete = yield* appendDescribed(frame, operation);
    }
    operations.push(...added);
    history.push(checkpoint());
  }
  return { operations, append, get incomplete() { return incomplete; },
    remove: () => restore(history.length - 2), reset: () => restore(0) };
}
