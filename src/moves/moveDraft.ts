import { createActivationTimingContext, findEffectDefinition, listSelectionCards,
  matchActivationTiming, type ChainLink, type NodeId } from '../core';
import { walkDescribedStart, walkDescribedResolution } from './describedDraft';
import { closeChain, openLink, passWindow, recordDefinedStep, summarizeDefinedEffect }
  from './recordEffect';
import { describeRouteDiagnostic, getBoardCardName } from './board';
import { refuseMove } from './moveMessages';
import { walkClauses } from './clauseDraft';
import { activationSourceCandidate, draftProblem, pick, pickOperand, stopDraft }
  from './draftQuestions';
import type { DraftAnswer, DraftCompletion, DraftFrame, DraftQuestion, DraftRequest, MoveDraft,
  NameSearch, PendingDraftQuestion, Walk } from './draftTypes';
import { hasController, listDraftEffects, pinEffect, projectActivationSources,
  type EffectFrame } from './effectCandidates';
import { walkProcedure, walkSpecialProcedure } from './procedureDraft';
import { startActionRecording, type RouteSession } from './routeSession';
import { orderWindowTriggers } from './triggerDraft';
import { groupDeckCandidates } from './groupDeckCandidates';
import { prepareWindowResponse } from './windowResponse';
import { guideChoiceDraft } from './choiceDraft';

type Activation = Extract<DraftRequest, { kind: 'activation' }>;
type Candidate = ReturnType<typeof listDraftEffects>[number];

function* selectActivation(frame: DraftFrame, request: Activation,
  recording: ReturnType<typeof startActionRecording>, response?: Candidate) {
  const actor = request.actor ?? 'self';
  const original = frame.choiceFork?.record.executable.lifecycle;
  if (original?.kind === 'activate') {
    const step = recording.nextStep();
    const link = { ...original.link, committedAt: step.id, id: step.nextId('link'),
      chainId: frame.state.chain?.id ?? step.nextId('chain') };
    return { step, link, pending: undefined, passId: undefined };
  }
  const available = listSelectionCards(frame.state, frame.session.catalog, actor, ['hand']);
  const cards = available.filter(card => hasController(card, actor));
  const pending = frame.state.pendingTriggers[0];
  const requested = request.source ?? pending?.source.instanceId;
  if (pending && requested !== pending.source.instanceId) {
    return yield* stopDraft(refuseMove('trigger-pending', ['pendingTriggers']).diagnostic);
  }
  const candidates = cards.map(card => {
    const row = activationSourceCandidate(frame, card, actor, true);
    if (row.diagnostic?.code === 'selector-fact-unknown'
      && listDraftEffects(frame.session, row.card, actor).some(item =>
        item.grantSource && !item.diagnostic)) return { ...row, diagnostic: undefined };
    return row;
  });
  const chosenSource = requested ? candidates.find(row => row.id === requested)
    : (yield* pick(frame, 'source', candidates))[0];
  if (!chosenSource) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  if (chosenSource.diagnostic) return yield* stopDraft(chosenSource.diagnostic);
  const source = chosenSource.card;
  frame.legend = { source };
  let chosen = response;
  if (!chosen) {
    const effects = listDraftEffects(frame.session, source, actor);
    chosen = pending ? yield* pickOperand(frame, 'effect', effects.filter(row =>
      row.definition === findEffectDefinition(frame.session.catalog, pending.effect)))
      : (yield* pick(frame, 'effect', effects))[0];
  }
  let passId: NodeId | undefined;
  const timingContext = createActivationTimingContext(frame.state, frame.session.catalog,
    actor, source);
  if (!frame.isFixedResponse && frame.state.window && !frame.state.chain && !pending
    && matchActivationTiming({ ...frame.state, window: null }, chosen.definition,
      timingContext) === 'verified') {
    const canRespond = matchActivationTiming(frame.state, chosen.definition,
      timingContext) !== 'unavailable';
    if (canRespond) passId = recording.nextStep().id;
    else yield* passWindow(frame, recording);
  }
  const step = recording.nextStep();
  const chain = frame.state.chain;
  const link: ChainLink = { actor, source, committedAt: step.id, id: step.nextId('link'),
    chainId: chain?.id ?? step.nextId('chain'), number: (chain?.links.length ?? 0) + 1,
    effect: chosen.effect, ...(chosen.grantSource && { grantSource: chosen.grantSource }) };
  return { link, pending: undefined, step, passId };
}

function* readResolution(frame: DraftFrame, request: Extract<DraftRequest, { kind: 'resolution' }>,
  recording: ReturnType<typeof startActionRecording>) {
  const pending = frame.state.chain?.links.filter(row => row.status !== 'resolved').at(-1);
  if (!pending || (request.linkId && pending.link.id !== request.linkId)) {
    return yield* stopDraft(draftProblem(frame, 'draft-link-missing'));
  }
  const { link } = pending;
  if (frame.state.window?.kind === 'link') yield* passWindow(frame, recording);
  return { link, pending, step: recording.nextStep(), passId: undefined };
}

function* walkMove(frame: DraftFrame, request: Exclude<DraftRequest, { kind: 'windowResponse' }>,
  recording: ReturnType<typeof startActionRecording>, commit: boolean,
  response?: Candidate): Walk<DraftCompletion> {
  if (request.kind === 'specialProcedure') return yield* walkSpecialProcedure(frame);
  if (request.kind === 'procedure') return yield* walkProcedure(frame, request.procedure);
  if (request.kind === 'manualActivation' || request.kind === 'manualProcedure') {
    return yield* walkDescribedStart(frame, request, recording);
  }
  const phase = request.kind;
  const { link, pending, step, passId } = phase === 'activation'
    ? yield* selectActivation(frame, request, recording, response)
    : yield* readResolution(frame, request, recording);
  if (pending && link.effect.kind === 'playerDescribed') {
    return yield* walkDescribedResolution(frame, pending, step, recording);
  }
  const effect = findEffectDefinition(frame.session.catalog, link.effect);
  if (!effect) return yield* stopDraft(draftProblem(frame, 'draft-definition-missing'));
  if (phase === 'activation') frame.activationPoint = openLink(step, link);
  const { actor, source, grantSource } = link;
  const activation = pending?.activationChoices?.filter(row => !row.effect
    || findEffectDefinition(frame.session.catalog, row.effect) === effect) ?? [];
  const effectFrame: EffectFrame = Object.assign(frame, { effect, link, phase, source, actor, step,
    activation, choices: activation.flatMap(row => row.choices), preceding: [] });
  if (phase === 'activation') projectActivationSources(effectFrame, link);
  const clauses = yield* walkClauses(effectFrame, pending);
  const shouldRecord = commit || phase === 'resolution' || !!frame.manual.notes
    || !!frame.manual.needsNotes;
  if (shouldRecord || passId) {
    const card = step.state.cards.find(row => row.instanceId === source.instanceId);
    const name = getBoardCardName(frame.session, card?.identity
      ?? { kind: 'known', konamiId: effect.konamiId });
    const { chainId, id: linkId } = link;
    const lifecycle = phase === 'activation' ? frame.activationPoint!
      : { kind: 'resolve', chainId, linkId } as const;
    const summary = summarizeDefinedEffect(effectFrame, clauses, name);
    yield* recordDefinedStep(effectFrame, recording, lifecycle, clauses, summary, passId,
      shouldRecord);
    if (phase === 'resolution'
      && recording.state.chain?.links.every(row => row.status === 'resolved')) {
      yield* closeChain(frame, recording);
    }
  }
  return { kind: 'clauses', source, effect: pinEffect(effect), grantSource,
    actor, phase, clauses, nodeId: step.id, counter: recording.counter, link };
}

/** 盤面を変更せず、入力する手の種類を決める。 */
export function startMoveDraft(request: DraftRequest): MoveDraft {
  return { request, answers: [] };
}

/** 回答を末尾に一つ追加する。検証結果は readMoveDraft で返す。 */
export function answerMoveDraft(draft: MoveDraft, answer: DraftAnswer): MoveDraft {
  return { ...draft, answers: [...draft.answers, answer] };
}

/** 応答を一つ戻し、変更後は後続の質問を組み立て直す。 */
export function backMoveDraft(draft: MoveDraft): MoveDraft {
  return { ...draft, answers: draft.answers.slice(0, -1) };
}

/** 確定前の入力を閉じる。 */
export function cancelMoveDraft(_draft: MoveDraft): null {
  return null;
}

function* reviewMove(frame: DraftFrame, request: DraftRequest, commit: boolean) {
  if (request.kind === 'windowResponse') {
    const prepared = yield* prepareWindowResponse(frame, request);
    const { recording } = prepared;
    const result = yield* walkMove(frame, prepared.request, recording, true, prepared.effect);
    return { result, session: recording.finish() };
  }
  const recording = startActionRecording(frame.session);
  const result = yield* walkMove(frame, request, recording, commit);
  const route = result.kind === 'procedure' ? result.session : recording.finish();
  if (request.kind === 'activation' || request.kind === 'manualActivation') {
    return { result, session: route };
  }
  const session = yield* orderWindowTriggers(frame, route);
  if (result.kind === 'clauses') return { result, session };
  const nodes = session.nodes.slice(frame.session.nodes.length);
  return { result: { ...result, nodes, session }, session };
}

function evaluateDraft(session: RouteSession, draft: MoveDraft, commit: boolean,
  searchCards?: NameSearch) {
  // 名前から補った定義は、この入力が確定した経路にだけ引き継ぐ。
  const frame: DraftFrame = { session: { ...session, catalog: { ...session.catalog } },
    state: session.state,
    identityPremises: [], operations: [], legend: {},
    selectedInstances: new Set(), searchCards, manual: {} };
  if ('source' in draft.request && draft.request.source) {
    frame.selectedInstances.add(draft.request.source);
  }
  frame.choiceFork = draft.choiceFork;
  const move = reviewMove(frame, draft.request, commit || !!draft.choiceFork);
  const walk = draft.choiceFork ? guideChoiceDraft(frame, draft.choiceFork, move) : move;
  let step = walk.next();
  let index = 0;
  while (!step.done && 'kind' in step.value && index < draft.answers.length) {
    step = walk.next(draft.answers[index++]);
  }
  let optionalQuestion: DraftQuestion | undefined;
  if (!step.done && 'kind' in step.value && step.value.isOptional) {
    optionalQuestion = describeQuestion(frame, step.value);
    step = walk.next({ kind: 'select', ids: [] });
  }
  const preview = { state: frame.state, operations: frame.operations,
    ...(frame.automaticPlacement && { automaticPlacement: frame.automaticPlacement }) };
  if (!step.done) {
    if (!('kind' in step.value)) {
      const diagnostic = describeRouteDiagnostic(frame.session, frame.state, step.value);
      return { kind: 'refusal', diagnostic, draft, preview } as const;
    }
    const question = describeQuestion(frame, step.value);
    if (step.value.continuationFor) {
      const diagnostic = describeRouteDiagnostic(frame.session, frame.state,
        step.value.continuationFor);
      return { kind: 'refusal', diagnostic, continuation: question, draft, preview } as const;
    }
    return { kind: 'question', question, draft, preview } as const;
  }
  if (index !== draft.answers.length) {
    const diagnostic = draftProblem(frame, 'draft-answer-invalid');
    return { kind: 'refusal', diagnostic, draft, preview } as const;
  }
  return { kind: 'complete', ...step.value, draft, preview,
    ...(optionalQuestion && { optionalQuestion }) } as const;
}

function describeQuestion(frame: DraftFrame, pending: PendingDraftQuestion): DraftQuestion {
  const { listCardGroups, continuationFor, ...question } = pending;
  if (listCardGroups) {
    const cardGroups = listCardGroups();
    return { ...question, cardGroups, candidates: cardGroups.flatMap(group => group.candidates) };
  }
  const { session, state } = frame;
  const diagnostic = question.diagnostic && describeRouteDiagnostic(session, state,
    question.diagnostic);
  const candidates = question.candidates.map(row => row.diagnostic
    ? { ...row, diagnostic: describeRouteDiagnostic(session, state, row.diagnostic) } : row);
  const groupedCandidates = groupDeckCandidates(frame, candidates);
  return { ...question, ...(diagnostic && { diagnostic, notice: diagnostic.reason }), candidates,
    ...(groupedCandidates && { groupedCandidates }) };
}

/** 同じ盤面と回答列から、次の質問・診断・完成したプレビューを再現する。 */
export function readMoveDraft(session: RouteSession, draft: MoveDraft, searchCards?: NameSearch) {
  const read = evaluateDraft(session, draft, false, searchCards);
  if (read.kind !== 'complete') return read;
  const { session: committed, ...result } = read;
  return result;
}

/** 指定の回答を再現し、コアが全手順を受け入れた場合だけ新しい経路を返す。 */
export function commitMoveDraft(session: RouteSession, draft: MoveDraft, searchCards?: NameSearch) {
  return evaluateDraft(session, draft, true, searchCards);
}
