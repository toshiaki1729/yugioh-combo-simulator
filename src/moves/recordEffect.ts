import { classifyLinkResolution, getExpectedUsageTransitions, type ChainLink, type ClauseOutcome,
  type EffectDefinition, type LifecyclePoint, type LocatedCard, type Player,
  type UsageTransition } from '../core';
import { buildWindowPass } from './bareProcedures';
import { getBoardCardName } from './board';
import { locate, stopDraft } from './draftQuestions';
import type { DraftFrame, Walk } from './draftTypes';
import { pinEffect } from './effectCandidates';
import { moveMessages } from './moveMessages';
import { startActionRecording, type StepContext } from './routeSession';

/** 一操作の記録に、パス・本体・必要なチェーン終了を順に追加する。 */
export type ActionRecording = ReturnType<typeof startActionRecording>;

/** 開いた応答機会で最後にパスする側を、その時点のリンクから決める。 */
export function* passWindow(frame: DraftFrame, recording: ActionRecording): Walk<void> {
  const { window } = recording.state;
  if (!window) return;
  const pass = buildWindowPass(recording.state, window);
  const failure = recording.record(recording.nextStep().id, pass);
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = recording.state;
}

/** 確定する節が使った全ポリシーを、コアが照合するのと同じ対象・時点で記録する。 */
export function* recordDefinedStep(frame: DraftFrame, recording: ActionRecording, step: StepContext,
  effect: EffectDefinition, source: LocatedCard, actor: Player,
  lifecycle: Extract<LifecyclePoint, { kind: 'activate' | 'resolve' | 'procedure' }>,
  clauses: ClauseOutcome[], summary: string, link?: ChainLink): Walk<void> {
  const pending = recording.state.chain?.links.find(row => row.link.id === link?.id);
  const resolution = lifecycle.kind === 'resolve' && pending
    ? classifyLinkResolution(recording.state, pending) : undefined;
  const applied = clauses.some(clause => clause.operations.length > 0);
  const pin = pinEffect(effect);
  const usageTransitions: UsageTransition[] = [];
  for (const policy of effect.usage) {
    const expected = getExpectedUsageTransitions(frame.state, { id: step.id, actor, lifecycle },
      pin, policy, applied, source, link, resolution);
    if (expected) usageTransitions.push(...expected);
  }
  const failure = recording.record(step.id, { actor, lifecycle, clauses, definitions: [pin],
    usageTransitions, summary, checked: moveMessages.checked.effect });
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = recording.state;
}

/** 解決時に実際に手札に加えた個体を、その名前で示す。 */
export function summarizeResolution(frame: DraftFrame, clauses: ClauseOutcome[], fallback: string) {
  const added = clauses.flatMap(clause => clause.operations).flatMap(operation => {
    if (operation.kind !== 'move' || operation.reason !== 'addToHand'
      || operation.to.zone !== 'hand') return [];
    const card = frame.state.cards.find(card => card.instanceId === operation.card.instanceId);
    return card ? [moveMessages.addToHand(getBoardCardName(frame.session, card.identity))] : [];
  });
  return added.join('') || fallback;
}

/** 同じ登場が場に残った発動元だけを、チェーンの終了時に墓地へ送る。 */
export function* closeChain(frame: DraftFrame, recording: ActionRecording): Walk<void> {
  const { chain, cards, turnPlayer } = recording.state;
  const step = recording.nextStep();
  const chainId = chain!.id;
  const clauses: ClauseOutcome[] = [];
  for (const { cleanupSource } of chain!.links) {
    if (!cleanupSource) continue;
    const card = cards.find(row => row.instanceId === cleanupSource.instanceId);
    if (!card || !('occurrenceId' in card.location)
      || card.location.occurrenceId !== cleanupSource.occurrenceId) continue;
    clauses.push({ clauseKey: 'cleanup', phase: 'chainClose', status: 'applied', choices: [],
      operations: [{ kind: 'move', card: locate(card), cause: 'rule', reason: 'send',
        to: { zone: 'graveyard', player: card.owner! } }] });
  }
  const lifecycle = { kind: 'closeChain', chainId, opens: { kind: 'afterChain', chainId,
    id: step.nextId('window') } } as const;
  const failure = recording.record(step.id, { lifecycle, clauses, actor: turnPlayer,
    summary: moveMessages.closeChain, checked: moveMessages.checked.closeChain });
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = recording.state;
  frame.operations.push(...clauses.flatMap(clause => clause.operations));
}
