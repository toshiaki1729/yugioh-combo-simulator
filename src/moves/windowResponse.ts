import { checkResponseWindow, createActivationTimingContext, matchActivationTiming } from '../core';
import { findDraftCardName, locate, pick, stopDraft, draftProblem } from './draftQuestions';
import type { DraftAnswer, DraftFrame, DraftRequest, Walk } from './draftTypes';
import { hasResponseTiming, listDraftEffects } from './effectCandidates';
import { forkMessages as words } from './forkMessages';
import { refuseMove } from './moveMessages';
import { startActionRecording } from './routeSession';
import { queryUnwarnedResponses } from './responseWarnings';

type Request = Extract<DraftRequest, { kind: 'windowResponse' }>;
type Manual = Extract<DraftRequest, { kind: 'manualActivation' }>;

function listOpponentCardGroups(frame: DraftFrame, warned: readonly number[]) {
  function collect(cids: readonly number[]) {
    return [...new Set(cids)].flatMap(konamiId => {
      const label = findDraftCardName(frame.session, konamiId);
      return label ? [{ id: String(konamiId), konamiId, label }] : [];
    });
  }
  const responses = queryUnwarnedResponses(frame.state, frame.state.window!,
    frame.session.catalog, warned);
  const byOutcome = (kind: 'can' | 'undecidable') =>
    collect(responses.filter(row => row.kind === kind).map(row => row.konamiId));
  const listed = [{ label: words.warned, candidates: collect(warned) },
    { label: words.defined, candidates: byOutcome('can') },
    { label: words.undecidable, candidates: byOutcome('undecidable') }]
    .filter(group => group.candidates.length);
  return [...listed, { label: words.search, candidates: [] }];
}

function* pickOpponentCard(frame: DraftFrame, warned: readonly number[]):
  Walk<Extract<DraftAnswer, { kind: 'name' }>> {
  const lookup = frame.searchCards;
  const search = lookup && ((query: string) => lookup(query).map(({ konamiId, name }) =>
    ({ id: String(konamiId), konamiId, label: name })));
  const answer = yield { kind: 'declareName', legendText: words.card, minimum: 1, maximum: 1,
    candidates: [], listCardGroups: () => listOpponentCardGroups(frame, warned), search };
  if (answer.kind !== 'name' || !findDraftCardName(frame.session, answer.konamiId)) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  return answer;
}

function* describeResponse(frame: DraftFrame, konamiId: number): Walk<Manual['description']> {
  const kinds = frame.session.getCard(konamiId)?.kinds
    ?? frame.session.catalog.cards.find(row => row.konamiId === konamiId)?.attributes.kinds;
  if (kinds?.length === 1 && kinds[0] === 'monster') return { domain: 'monster' };
  const options = [
    { id: 'sendToGraveyard', label: words.manualCard },
    { id: 'stayOnField', label: words.manualStay },
    { id: 'effect', label: words.manualEffect },
  ] as const;
  const choices = !kinds?.length || kinds.includes('monster')
    ? [...options, { id: 'monster', label: words.manualMonster } as const] : options;
  const [choice] = yield* pick(frame, 'option', choices);
  return choice.id === 'monster' ? { domain: 'monster' }
    : { domain: 'spellTrap', activation: choice.id };
}

/** 相手の個体を仮置きし、元の窓への発動だけを通常の節入力に渡す。 */
export function* prepareWindowResponse(frame: DraftFrame, request: Request) {
  const { window } = frame.state;
  const ref = frame.session.bookContext?.ref;
  if (ref?.id !== request.branch.id || ref.revision !== request.branch.revision
    || !window || window.id !== request.windowId) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const actor = 'opponent' as const;
  const issue = checkResponseWindow(frame.state, window, actor, frame.session.catalog);
  if (issue) return yield* stopDraft({ ...issue.diagnostic, status: issue.status });
  const { konamiId, premise } = yield* pickOpponentCard(frame, request.warned);
  const name = findDraftCardName(frame.session, konamiId)!;
  const { catalog, getBaseDefinition } = frame.session;
  if (!catalog.cards.some(row => row.konamiId === konamiId)) {
    const definition = getBaseDefinition?.(konamiId);
    if (definition?.konamiId !== konamiId) {
      return yield* stopDraft(refuseMove('response-card-data-missing', ['card'], name).diagnostic);
    }
    const cards = [...catalog.cards, definition];
    frame.session = { ...frame.session, catalog: { ...catalog, cards } };
  }
  const recording = startActionRecording(frame.session);
  const staged = recording.stageResponseCard(konamiId, premise ?? {
    assumptions: [words.hand(name)], evidenceIds: [],
  });
  if (!staged.ok) return yield* stopDraft({ ...staged.diagnostic, status: staged.status });
  const { card } = staged;
  frame.isFixedResponse = true;
  frame.state = recording.state;
  const source = card.instanceId;
  frame.selectedInstances.add(source);
  frame.legend = { source: locate(card) };
  const timingContext = createActivationTimingContext(frame.state, frame.session.catalog,
    actor, locate(card));
  const effects = listDraftEffects({ ...frame.session, state: frame.state }, locate(card), actor)
    .filter(row => hasResponseTiming(row.definition) && !row.diagnostic
      && row.definition.timing.phases.includes(frame.state.phase)
      && matchActivationTiming(frame.state, row.definition, timingContext) === 'verified');
  const manual = { id: 'manual', label: words.manual };
  const [choice] = yield* pick(frame, 'effect', [...effects, manual]);
  if ('definition' in choice) {
    return { recording, request: { kind: 'activation', actor, source }, effect: choice } as const;
  }
  const description = yield* describeResponse(frame, konamiId);
  return { recording, request: { kind: 'manualActivation', actor, source, description } } as const;
}
