import { classifyLinkResolution, findEffectDefinition, getExpectedUsageTransitions,
  CURRENT_EVALUATOR_VERSION, findFieldOccurrence, findFieldSpellReplacement,
  findPendingDisposal, isCardActivation, recordResponsePriority,
  type Catalog, type ChainLink, type ClauseOutcome, type ExecutableNode, type GameState,
  type EffectDefinition, type LifecyclePoint, type NodeId,
  type UsageTransition } from '../core';
import { buildWindowPass } from './bareProcedures';
import { chooseActivationWindow } from './activationWindow';
import { getBoardCardName } from './board';
import { readManualProcessing } from './manualDraft';
import { summarizeManual } from './manualSummary';
import { locate, stopDraft } from './draftQuestions';
import type { DraftFrame, Walk } from './draftTypes';
import { pinEffect, type EffectFrame } from './effectCandidates';
import { moveMessages } from './moveMessages';
import { startActionRecording, type StepContext } from './routeSession';

/** 発動の試算と確定で、同じ応答先とリンクの機会を使う。 */
export function openLink(step: StepContext, link: ChainLink) {
  const window = step.state.window;
  return { kind: 'activate', link,
    ...(window && { respondsTo: recordResponsePriority(step.state, window, link.actor) }),
    opens: { kind: 'link', id: step.nextId('window'), chainId: link.chainId, linkId: link.id },
  } as const;
}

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

/** 手順本体と登場時の節が使う定義を固定し、定義ごとの対象に使用回数を付ける。 */
export function buildDefinitionUsage(state: GameState, catalog: Catalog,
  node: Pick<ExecutableNode, 'id' | 'actor' | 'lifecycle'>, clauses: ClauseOutcome[],
  effect?: EffectDefinition, link?: ChainLink, auxiliary?: ReadonlySet<EffectDefinition>) {
  const pending = state.chain?.links.find(row => row.link.id === link?.id);
  const resolution = node.lifecycle.kind === 'resolve' && pending
    ? classifyLinkResolution(state, pending) : undefined;
  const definitions = new Set(effect ? [effect] : []);
  const references = [...pending?.auxiliaryEffects ?? [],
    ...clauses.flatMap(row => row.effect ?? [])];
  for (const pin of references) {
    const definition = findEffectDefinition(catalog, pin);
    if (definition) definitions.add(definition);
  }
  for (const definition of auxiliary ?? []) definitions.add(definition);
  const usageTransitions: UsageTransition[] = [];
  for (const definition of definitions) {
    const own = clauses.filter(row => (row.effect
      ? findEffectDefinition(catalog, row.effect) : effect) === definition);
    const applied = own.some(clause => clause.operations.length > 0);
    const summon = own.flatMap(row => row.operations).find(op => op.kind === 'summon');
    for (const policy of definition.usage) {
      const expected = getExpectedUsageTransitions(state, node, definition, policy, applied,
        link?.source ?? summon?.card, link, resolution);
      if (expected) usageTransitions.push(...expected);
    }
  }
  return { definitions: [...definitions].map(pinEffect), usageTransitions };
}

/** 定義を使う一手を、選んだ応答の機会とともに確定する。 */
export function* recordDefinedStep(frame: EffectFrame, recording: ActionRecording,
  lifecycle: Extract<LifecyclePoint, { kind: 'activate' | 'resolve' | 'procedure' }>,
  clauses: ClauseOutcome[], summary: string, passId?: NodeId, commit = true): Walk<void> {
  const { step, actor, effect, link, auxiliary } = frame;
  const usage = buildDefinitionUsage(step.state, frame.session.catalog,
    { id: step.id, actor, lifecycle }, clauses, effect, link, auxiliary);
  const processing = yield* readManualProcessing(frame);
  if (processing && lifecycle.kind !== 'activate') {
    summary = isCardActivation(effect) ? summary + summarizeManual(frame, clauses, '')
      : summarizeManual(frame, clauses, summary);
  }
  const fields = { actor, lifecycle, clauses, premises: frame.identityPremises, ...usage,
    ...(processing && { processing }), summary, checked: moveMessages.checked.effect };
  if (passId && lifecycle.kind === 'activate') {
    fields.lifecycle = yield* chooseActivationWindow(frame, recording, step.id, passId,
      { ...fields, lifecycle });
  }
  if (!commit) return;
  const failure = recording.record(step.id, fields);
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = recording.state;
}

/** カードの発動を区別し、効果で手札に加えた個体は名前で示す。 */
export function summarizeDefinedEffect(frame: EffectFrame, clauses: ClauseOutcome[], name: string) {
  const { effect, phase } = frame;
  const label = effect.printedLabel;
  if (isCardActivation(effect)) {
    return phase === 'activation' ? summarizeCardActivation(frame, frame.link!,
      clauses.map(row => row.operations), name)
      : moveMessages.resolveCard(name, label);
  }
  if (phase === 'activation') {
    return moveMessages.activate(name, frame.manual.needsNotes ? null : label);
  }
  return summarizeResolution(frame, clauses, moveMessages.resolve(name, label));
}

/** カードの発動に伴って墓地へ送ったフィールド魔法も、手順の要約に残す。 */
export function summarizeCardActivation(frame: DraftFrame, link: ChainLink,
  groups: readonly ClauseOutcome['operations'][], name: string) {
  const summary = moveMessages.activateCard(name, link.effect.printedLabel);
  for (const operations of groups) {
    const send = findFieldSpellReplacement(link, operations);
    if (!send) continue;
    const old = frame.state.cards.find(card => card.instanceId === send.card.instanceId)!;
    return moveMessages.fieldSpellSent(getBoardCardName(frame.session, old.identity)) + summary;
  }
  return summary;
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
  const { chain, turnPlayer } = recording.state;
  const step = recording.nextStep();
  const chainId = chain!.id;
  const clauses: ClauseOutcome[] = [];
  let summary = moveMessages.closeChain;
  const sources = new Map(chain!.links.flatMap(({ cleanupSource }) =>
    cleanupSource ? [[cleanupSource.occurrenceId, cleanupSource] as const] : []));
  for (const cleanupSource of sources.values()) {
    const card = findFieldOccurrence(recording.state, cleanupSource, CURRENT_EVALUATOR_VERSION);
    if (!card) continue;
    if (findPendingDisposal(recording.state, card)) {
      summary += moveMessages.negatedCardSent(getBoardCardName(frame.session, card.identity));
    }
    clauses.push({ clauseKey: 'cleanup', phase: 'chainClose', status: 'applied', choices: [],
      operations: [{ kind: 'move', card: locate(card), cause: 'rule', reason: 'send',
        to: { zone: 'graveyard', player: card.owner! } }] });
  }
  const lifecycle = { kind: 'closeChain', chainId, opens: { kind: 'afterChain', chainId,
    id: step.nextId('window') } } as const;
  const failure = recording.record(step.id, { lifecycle, clauses, actor: turnPlayer,
    summary, checked: moveMessages.checked.closeChain });
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = recording.state;
  frame.operations.push(...clauses.flatMap(clause => clause.operations));
}
