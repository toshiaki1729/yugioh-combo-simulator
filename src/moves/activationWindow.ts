import { checkActivationBeforeCosts, type ActivationRequirement, type ChainLink,
  type LifecyclePoint, type NodeId } from '../core';
import { buildWindowPass } from './bareProcedures';
import { pick, stopDraft } from './draftQuestions';
import type { DraftFrame, Walk } from './draftTypes';
import { moveMessages } from './moveMessages';
import type { ActionRecording } from './recordEffect';
import type { ActionStep } from './routeSession';
import { projectActivationSources, type EffectFrame } from './effectCandidates';

type Activation = Extract<LifecyclePoint, { kind: 'activate' }>;

/** 支払いを反映した盤面や、支払った個体を参照する取り決めを探す。 */
export function needsPaymentCheck(requirement: ActivationRequirement): boolean {
  if (requirement.at === 'afterCosts') return true;
  switch (requirement.kind) {
    case 'process': return requirement.binding?.kind === 'payment';
    case 'all':
    case 'any': return requirement.requirements.some(needsPaymentCheck);
    case 'option': return Object.values(requirement.options).some(needsPaymentCheck);
    case 'if': return [requirement.test, requirement.then, requirement.otherwise]
      .some(needsPaymentCheck);
    default: return false;
  }
}

/** 応答とパス後の両方があるときは、どちらでも発動できない場合だけ入力を止める。 */
export function* prepareActivation(frame: EffectFrame, link: ChainLink, passId?: NodeId) {
  projectActivationSources(frame, link);
  if (frame.isFixedResponse || frame.choiceFork) return;
  const check = (state: EffectFrame['state']) =>
    checkActivationBeforeCosts(state, frame.effect, link, frame.session.catalog);
  const issue = check(frame.state);
  if (!issue || (passId && !check({ ...frame.state, window: null }))) return;
  return yield* stopDraft({ ...issue.diagnostic, status: issue.status });
}

/** 場に置く操作も含めて両方の時点を照合し、両方で発動できる場合だけ選択を求める。 */
export function* chooseActivationWindow(frame: DraftFrame, recording: ActionRecording,
  id: NodeId, passId: NodeId, fields: ReturnType<ActionStep> & { lifecycle: Activation }):
  Walk<Activation> {
  const { respondsTo, ...afterPass } = fields.lifecycle;
  const response = recording.preview(id, fields);
  const pass = buildWindowPass(recording.state, respondsTo!);
  const passed = recording.preview(passId, pass);
  const open = passed.ok ? recording.preview(id, { ...fields, lifecycle: afterPass }, passed.value)
    : passed;
  if (!open.ok) {
    if (response.ok) return fields.lifecycle;
    const failure = response.diagnostic.code === 'effect-timing-invalid' ? open : response;
    return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  }
  if (response.ok) {
    frame.legend = { source: fields.lifecycle.link.source, effect: fields.lifecycle.link.effect };
    const options = Object.entries(moveMessages.windowTiming).map(([id, label]) => ({ id, label }));
    const [selected] = yield* pick(frame, 'windowTiming', options);
    if (selected.id === 'respond') return fields.lifecycle;
  }
  recording.record(passId, pass);
  const { window, history } = recording.state;
  frame.state = { ...frame.state, window, history };
  return afterPass;
}
