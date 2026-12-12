import { buildActivationPlacement, classifyLinkResolution, describeNegation, describePlayerEffect,
  listSelectionCards, type ChainLink,
  type ChainState, type ClauseOutcome, type LifecyclePoint } from '../core';
import { getBoardCardName } from './board';
import { pickPlacement } from './draftPlacement';
import { activationSourceCandidate, cardCandidate, draftProblem, locate, pick, stopDraft }
  from './draftQuestions';
import type { DraftCompletion, DraftFrame, DraftRequest, Walk } from './draftTypes';
import { startManualPreview } from './manualPreview';
import { readManualProcessing, walkManualList } from './manualDraft';
import { manualMessages } from './manualMessages';
import { listVocabulary, type ManualFrame } from './manualOperations';
import { getManualCardName, summarizeManual } from './manualSummary';
import { moveMessages } from './moveMessages';
import { getSetZone } from './procedureChoices';
import { closeChain, openLink, passWindow, summarizeCardActivation, type ActionRecording }
  from './recordEffect';
import type { StepContext } from './routeSession';

type Request = Extract<DraftRequest, { kind: 'manualActivation' | 'manualProcedure' }>;
type Point = Extract<LifecyclePoint, { kind: 'procedure' | 'activate' | 'resolve' }>;

function* recordDescribed(frame: ManualFrame, lifecycle: Point, recording: ActionRecording,
  fallback: string, negation?: { code: string; reason: string }): Walk<DraftCompletion> {
  const { step, phase, actor } = frame;
  frame.manual.needsNotes = true;
  const fields = { phase, clauseKey: 'manual', choices: [] };
  let clause: ClauseOutcome;
  if (negation) {
    const { code, reason } = negation;
    clause = { ...fields, status: 'skipped', operations: [], code, reason };
  } else {
    const list = yield* walkManualList(frame);
    const operations = [...frame.operations];
    clause = list.status === 'applied' ? { ...fields, status: 'applied', operations }
      : { ...fields, status: 'failed', operations, code: 'clause-failed',
        reason: moveMessages.clauseReasons['clause-failed'] };
  }
  const processing = yield* readManualProcessing(frame);
  const clauses = [clause];
  const summary = lifecycle.kind === 'activate' ? fallback
    : summarizeManual(frame, clauses, fallback);
  const failure = recording.record(step.id, { actor, lifecycle, processing, clauses, summary,
    premises: frame.identityPremises, checked: fallback });
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = recording.state;
  if (phase === 'resolution' && frame.state.chain?.links.every(row => row.status === 'resolved')) {
    yield* closeChain(frame, recording);
  }
  return { kind: 'described', nodes: recording.finish().nodes.slice(frame.session.nodes.length) };
}

/** 新しい手順と発動では、その手の前の所在を発動元として固定する。 */
export function* walkDescribedStart(frame: DraftFrame, request: Request,
  recording: ActionRecording): Walk<DraftCompletion> {
  const actor = request.actor ?? 'self';
  const available = request.kind === 'manualActivation'
    ? listSelectionCards(frame.state, frame.session.catalog, actor, ['hand']) : frame.state.cards;
  const cards = available.filter(card => card.owner === actor
    && !['side', 'deck', 'material'].includes(card.location.zone));
  const candidates = cards.map(card => request.kind === 'manualActivation'
    ? activationSourceCandidate(frame, card, actor, card.identity.kind === 'known')
    : { ...cardCandidate(frame, card), diagnostic: undefined });
  const selected = request.source ? candidates.find(row => row.id === request.source)
    : (yield* pick(frame, 'source', candidates))[0];
  if (selected?.diagnostic) return yield* stopDraft(selected.diagnostic);
  const id = selected?.id;
  const card = cards.find(row => row.instanceId === id);
  if (!card) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  const source = locate(card);
  frame.legend = { source, action: 'manual', byHand: true };
  const window = frame.state.window;
  if (!frame.isFixedResponse && window && window.kind !== 'link') {
    const shouldPass = request.kind === 'manualProcedure' || (yield* pick(frame, 'windowTiming',
      listVocabulary(moveMessages.windowTiming)))[0].id === 'pass';
    if (shouldPass) yield* passWindow(frame, recording);
  }
  const step = recording.nextStep();
  const name = getManualCardName(frame, card);
  if (request.kind === 'manualProcedure') {
    const scope = Object.assign(frame, { actor, step, source, phase: 'procedure' as const });
    const description = { kind: 'playerDescribed', domain: 'procedure', source,
      ...(request.label && { label: request.label }) } as const;
    return yield* recordDescribed(scope, { kind: 'procedure', description,
      opens: { kind: 'afterProcedure', id: step.nextId('window') } }, recording,
      manualMessages.procedure);
  }
  const scope = Object.assign(frame, { actor, step, source, phase: 'activation' as const });
  const effect = describePlayerEffect(card, step.id, request.description, request.label);
  const chain = frame.state.chain;
  const link: ChainLink = { effect, source, actor, id: step.nextId('link'), committedAt: step.id,
    chainId: chain?.id ?? step.nextId('chain'), number: (chain?.links.length ?? 0) + 1 };
  const lifecycle = openLink(step, link);
  frame.activationPoint = lifecycle;
  const isCard = effect.domain === 'spellTrap' && effect.activation !== 'effect';
  if (isCard) {
    const zone = getSetZone(frame.session, card);
    const to = yield* pickPlacement(scope, card, [zone], actor, 'up', [], true);
    const placement = { kind: 'move', card: source, cause: 'rule', reason: 'place', to } as const;
    yield* startManualPreview(scope).append(buildActivationPlacement(frame.state, link, placement));
  }
  const summary = isCard ? summarizeCardActivation(frame, link, [frame.operations], name)
    : moveMessages.activate(name, null);
  return yield* recordDescribed(scope, lifecycle, recording, summary);
}

/** リンクの発動前の所在と記述を保ち、解決時の操作だけを新しく入力する。 */
export function* walkDescribedResolution(frame: DraftFrame, pending: ChainState['links'][number],
  step: StepContext, recording: ActionRecording): Walk<DraftCompletion> {
  const { link } = pending;
  const { actor, source, effect, chainId, id: linkId } = link;
  const scope = Object.assign(frame, { actor, source, step, phase: 'resolution' as const });
  frame.legend = { action: 'manual', source };
  const resolution = classifyLinkResolution(frame.state, pending);
  const negation = resolution === 'normal' ? undefined : describeNegation(resolution, step.id,
    linkId);
  const card = frame.state.cards.find(row => row.instanceId === source.instanceId);
  const name = card ? getManualCardName(frame, card)
    : getBoardCardName(frame.session, { kind: 'known', konamiId: effect.konamiId });
  return yield* recordDescribed(scope, { kind: 'resolve', chainId, linkId,
    description: 'playerDescribed' }, recording, moveMessages.resolve(name, effect.printedLabel),
    negation);
}
