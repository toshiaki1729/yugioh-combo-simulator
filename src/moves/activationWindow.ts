import type { LifecyclePoint, NodeId } from '../core';
import { buildWindowPass } from './bareProcedures';
import { pick, stopDraft } from './draftQuestions';
import type { DraftFrame, Walk } from './draftTypes';
import { moveMessages } from './moveMessages';
import type { ActionRecording } from './recordEffect';
import type { ActionStep } from './routeSession';

type Activation = Extract<LifecyclePoint, { kind: 'activate' }>;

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
