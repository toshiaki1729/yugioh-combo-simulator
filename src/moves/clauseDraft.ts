import { canRecordFailure, classifyLinkResolution, describeNegation, getDeckRemoval,
  getRespondedLink, matchesPresence, readClausePrerequisite, type ChainState,
  type ChoiceDefinition, type ClauseOutcome, type EffectClause, type InstanceId,
  type RecordedChoice, type Selector } from '../core';
import { applyDraftAction } from './draftActions';
import { describeDraftOptions } from './draftOptions';
import { pickDeckCards } from './draftSearch';
import { draftProblem, pick, pickCardName, stopDraft } from './draftQuestions';
import type { Walk } from './draftTypes';
import { checkDraftSelector, listSelectorCandidates, pinEffect, type EffectFrame }
  from './effectCandidates';
import { moveMessages } from './moveMessages';
import { previewOperation } from './previewOperation';
import { appendFieldEntries } from './fieldEntryDraft';

type Outcome = 'apply' | 'skip' | 'fail' | 'partial';

function* readChoice(frame: EffectFrame, choice: ChoiceDefinition,
  revealCards?: readonly InstanceId[], status: Outcome = 'apply',
  subjectSelector?: Selector): Walk<RecordedChoice> {
  const { key: choiceKey, kind } = choice;
  frame.legend = { ...frame.legend, choiceKey };
  if (kind === 'option') {
    const origin = getPlacementOption(frame, choice);
    if (origin) return { kind, choiceKey, optionKey: origin };
    const rows = describeDraftOptions(frame.effect, choice);
    if (!rows.ok) return yield* stopDraft(rows.diagnostic);
    return { kind, choiceKey, optionKey: (yield* pick(frame, kind, rows.value))[0].id };
  }
  if (kind === 'declareName') {
    return { kind, choiceKey, konamiId: yield* pickCardName(frame) };
  }
  frame.legend = { ...frame.legend, zones: choice.selector.zones };
  if (!revealCards && choice.selector.zones.includes('deck')) {
    const cards = yield* pickDeckCards(frame, choice.selector, kind, choice.minimum,
      choice.maximum, subjectSelector);
    return { kind, choiceKey, cards };
  }
  let candidates = listSelectorCandidates(frame, choice.selector);
  let { minimum, maximum } = choice;
  if (revealCards) {
    candidates = candidates.filter(row => revealCards.includes(row.id));
    if (status === 'apply') minimum = Math.max(minimum, revealCards.length);
    if (status === 'partial') minimum = Math.max(minimum, 1);
    maximum = Math.min(maximum, revealCards.length);
  }
  const selected = yield* pick(frame, kind, candidates, minimum, maximum);
  return { kind, choiceKey, cards: selected.map(row => row.id) };
}

function getPlacementOption(frame: EffectFrame,
  choice: Extract<ChoiceDefinition, { kind: 'option' }>) {
  if (frame.phase !== 'activation') return;
  const source = frame.state.cards.find(row => row.instanceId === frame.source.instanceId)!;
  const options = new Map<string, boolean>();
  for (const entry of frame.effect.clauses) {
    if (entry.phase !== 'activation' || !entry.isMandatory || entry.capability !== 'supported'
      || entry.whenOption?.choiceKey !== choice.key) continue;
    const { action } = entry;
    if (action.kind !== 'move' || action.reason !== 'place' || action.cause !== 'rule'
      || action.selector.relation !== 'effectSource') continue;
    const issue = checkDraftSelector(frame, action.selector, source);
    if (issue?.status === '情報不足') return;
    options.set(entry.whenOption.optionKey, !issue);
  }
  if (choice.optionKeys.some(key => !options.has(key))) return;
  const matches = choice.optionKeys.filter(key => options.get(key));
  if (matches.length === 1) return matches[0];
}

function makeLegend(frame: EffectFrame, entry: EffectClause) {
  const action = entry.capability === 'supported' ? entry.action : undefined;
  return { action: action?.kind ?? 'manual' as const, effect: pinEffect(frame.effect),
    clauseKey: entry.key, source: frame.source, sourceText: entry.sourceText,
    ...(action && 'selector' in action && { zones: action.selector.zones }),
    ...(action && 'count' in action && { quantity: action.count }),
    ...(action && 'to' in action && { destination: action.to }) };
}

function matchesDraftPresence(frame: EffectFrame, entry: EffectClause, outcome: ClauseOutcome) {
  return matchesPresence(frame.state, outcome, entry, frame.link,
    getRespondedLink(frame.state, frame.link));
}

function* chooseStatus(frame: EffectFrame, entry: EffectClause, initial: ClauseOutcome,
  revealCards?: readonly InstanceId[]): Walk<Outcome> {
  const alternatives: { id: Outcome }[] = [{ id: 'apply' }];
  if (!entry.isMandatory) alternatives.push({ id: 'skip' });
  if (frame.phase === 'resolution' && entry.capability === 'supported'
    && entry.action.kind !== 'checkPresence' && canRecordFailure(entry, false)) {
    alternatives.push({ id: 'fail' });
    const { action } = entry;
    const subject = frame.choices.find(choice => choice.choiceKey === entry.subjectChoice);
    const multiple = entry.choices.some(choice => 'maximum' in choice && choice.maximum > 1
      && !(action.kind === 'summon' && action.materials?.choiceKey === choice.key));
    const hasSeveral = multiple || (subject && 'cards' in subject && subject.cards.length > 1);
    if ('selector' in action && (revealCards ? revealCards.length > 1 : hasSeveral)) {
      alternatives.push({ id: 'partial' });
    }
  }
  const status = alternatives.length === 1 ? 'apply'
    : (yield* pick(frame, 'clauseStatus', alternatives))[0].id;
  if (status === 'apply' && !matchesDraftPresence(frame, entry, initial)) {
    if (frame.phase === 'resolution') return 'fail';
    return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
  }
  return status;
}

function* recordManual(frame: EffectFrame, entry: EffectClause): Walk<'applied' | 'failed'> {
  const answer = yield { ...frame.legend, kind: 'manualClause', code: 'manual-required',
    candidates: [], minimum: 0,
    maximum: 0, notice: moveMessages.manualClause };
  if (answer.kind !== 'manual' || (answer.status === 'failed' && frame.phase !== 'resolution')) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  for (const operation of answer.operations) yield* previewOperation(frame, operation, entry);
  return answer.status;
}

function getSubjectChoiceKey(entry: EffectClause) {
  const materialKey = entry.capability === 'supported' && entry.action.kind === 'summon'
    ? entry.action.materials?.choiceKey : undefined;
  return entry.subjectChoice ?? entry.choices.find(choice =>
    'minimum' in choice && choice.key !== materialKey)?.key;
}

function* bindAction(frame: EffectFrame, entry: Extract<EffectClause, { capability: 'supported' }>,
  choices: RecordedChoice[], revealCards: readonly InstanceId[] | undefined, partial: boolean) {
  const subjectKey = getSubjectChoiceKey(entry);
  const local = choices.find(choice => choice.choiceKey === subjectKey);
  const subject = entry.subjectChoice
    ? frame.choices.find(choice => choice.choiceKey === entry.subjectChoice) : local;
  if (entry.subjectChoice && (!subject || !('cards' in subject))) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const selected = subject && 'cards' in subject ? subject.cards : undefined;
  if (!partial && revealCards && selected && revealCards.some(id => !selected.includes(id))) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const bound = revealCards && selected ? selected.filter(id => revealCards.includes(id))
    : revealCards ?? selected;
  const needsSubset = partial && !(revealCards && local && bound?.length === 1);
  yield* applyDraftAction(frame, entry, choices, bound, needsSubset, revealCards?.length);
}

function* collectClauseChoices(frame: EffectFrame, entry: EffectClause, choices: RecordedChoice[],
  revealCards: readonly InstanceId[] | undefined, status: Outcome) {
  const earlier = frame.choices;
  const subjectKey = getSubjectChoiceKey(entry);
  const materialKey = entry.capability === 'supported' && entry.action.kind === 'summon'
    ? entry.action.materials?.choiceKey : undefined;
  for (const choice of entry.choices) {
    if (choices.some(row => row.choiceKey === choice.key)) continue;
    if (status === 'fail' && choice.key !== entry.subjectChoice && choice.key !== materialKey) {
      continue;
    }
    frame.choices = [...earlier, ...choices];
    const searched = choice.key === subjectKey ? revealCards : undefined;
    const subjectSelector = choice.key === subjectKey && entry.capability === 'supported'
      && 'selector' in entry.action ? entry.action.selector : undefined;
    choices.push(yield* readChoice(frame, choice, searched, status, subjectSelector));
  }
  frame.choices = status === 'fail' ? earlier : [...earlier, ...choices];
}

function* walkClause(frame: EffectFrame, entry: EffectClause, applied: Set<string>,
  previous: Map<string, ClauseOutcome>): Walk<ClauseOutcome> {
  const choices: RecordedChoice[] = [];
  const initial = { clauseKey: entry.key, phase: frame.phase, status: 'applied', operations: [],
    choices } as const;
  const reasons = moveMessages.clauseReasons;
  const skip = { ...initial, status: 'skipped', code: 'condition-skipped',
    reason: reasons['condition-skipped'] } as const;
  const prior = entry.requiresApplied && previous.get(entry.requiresApplied);
  const { enabled, followup } = readClausePrerequisite(entry, applied,
    prior ? getDeckRemoval(prior) : undefined);
  if (!enabled) return skip;
  const gate = entry.whenOption;
  if (gate) {
    const local = entry.choices.find(choice => choice.key === gate.choiceKey);
    if (local) choices.push(yield* readChoice(frame, local));
    const selected = [...frame.choices, ...choices].find(row => row.choiceKey === gate.choiceKey);
    if (selected?.kind !== 'option') {
      return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
    }
    if (selected.optionKey !== gate.optionKey) return skip;
  }
  const action = entry.capability === 'supported' ? entry.action : undefined;
  const revealCards = action?.kind === 'reveal' ? followup : undefined;
  const status = yield* chooseStatus(frame, entry, initial, revealCards);
  if (status === 'skip') {
    return { ...skip, code: 'optional-declined', reason: reasons['optional-declined'] };
  }
  const failed = { ...initial, status: 'failed', code: 'clause-failed',
    reason: reasons['clause-failed'] } as const;
  const earlier = frame.choices;
  yield* collectClauseChoices(frame, entry, choices, revealCards, status);
  if (status === 'fail') {
    if (!matchesDraftPresence(frame, entry, failed)) {
      return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
    }
    return failed;
  }
  frame.legend = makeLegend(frame, entry);
  let wasFailed = status === 'partial';
  if (entry.capability === 'unsupported') {
    wasFailed = (yield* recordManual(frame, entry)) === 'failed';
  } else yield* bindAction(frame, entry, choices, revealCards, wasFailed);
  const result = { ...(wasFailed ? failed : initial), operations: frame.clause!.operations };
  if (wasFailed && !getDeckRemoval(result)) frame.choices = earlier;
  return result;
}

/** 発動時の選択を引き継ぎ、指定の段階だけを定義順にたどる。 */
export function* walkClauses(frame: EffectFrame, pending?: ChainState['links'][number]):
  Walk<ClauseOutcome[]> {
  const entries = frame.effect.clauses.filter(entry => entry.phase === frame.phase);
  const resolution = pending && classifyLinkResolution(frame.state, pending);
  if (resolution && resolution !== 'normal') {
    const { code, reason } = describeNegation(resolution, frame.step.id, pending!.link.id);
    return entries.map(({ key, phase }) => ({ clauseKey: key, phase, status: 'skipped',
      code, reason, choices: [], operations: [] }));
  }
  const applied = new Set(pending?.appliedActivationClauses);
  const previous = new Map<string, ClauseOutcome>();
  const dependencies = new Map<string, ClauseOutcome['operations']>();
  const outcomes: ClauseOutcome[] = [];
  const start = frame.operations.length;
  for (const entry of entries) {
    frame.clause = { before: [], after: [], operations: [] };
    frame.legend = makeLegend(frame, entry);
    frame.preceding = dependencies.get(entry.requiresApplied ?? '') ?? [];
    const result = yield* walkClause(frame, entry, applied, previous);
    outcomes.push(...frame.clause.before, result);
    appendFieldEntries(outcomes, frame.clause.after);
    previous.set(entry.key, result);
    if (result.status === 'applied') {
      applied.add(entry.key);
      dependencies.set(entry.key, [...frame.preceding, ...result.operations]);
    }
  }
  frame.operations.splice(start, frame.operations.length - start,
    ...outcomes.flatMap(outcome => outcome.operations));
  return outcomes;
}
