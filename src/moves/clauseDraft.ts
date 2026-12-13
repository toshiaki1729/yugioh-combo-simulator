import { bindMaterialSelector, canRecordFailure, checkDeclarationSpelling, classifyLinkResolution,
  canNegateTarget, isAdditionProhibited, CURRENT_EVALUATOR_VERSION, describeNegation,
  getDeckRemoval, getDeclaredChoiceName, getRespondedLink, getTargetMinimum, matchesPresence,
  readClausePrerequisite, type ChainState, type ChoiceDefinition, type ClauseOutcome,
  type EffectClause, type InstanceId, type RecordedChoice, type Selector } from '../core';
import { applyDraftAction } from './draftActions';
import { describeDraftOptions, getPlacementOption } from './draftOptions';
import { confirmDirectSelection, pickDeckCards } from './draftSearch';
import { draftProblem, pick, pickCardName, recordCardChoice, stopDraft } from './draftQuestions';
import type { Walk } from './draftTypes';
import { listSelectorCandidates, makeLegend, type EffectFrame } from './effectCandidates';
import { moveMessages } from './moveMessages';
import { walkManualList } from './manualDraft';
import { appendFieldEntries } from './fieldEntryDraft';
import { prepareClauseWalk } from './choicePrefix';
import { acceptFixedChoice } from './choiceDraft';
type Outcome = 'apply' | 'skip' | 'fail' | 'partial';

function* readChoice(frame: EffectFrame, choice: ChoiceDefinition,
  revealCards?: readonly InstanceId[], status: Outcome = 'apply',
  subjectSelector?: Selector, isMoveCost = false): Walk<RecordedChoice> {
  const { key: choiceKey, kind } = choice;
  frame.legend = { ...frame.legend, choiceKey };
  if (kind === 'option') {
    const origin = getPlacementOption(frame, choice);
    if (origin) return yield* acceptFixedChoice(frame, { kind, choiceKey, optionKey: origin });
    const rows = describeDraftOptions(frame.effect, choice);
    if (!rows.ok) return yield* stopDraft(rows.diagnostic);
    return { kind, choiceKey, optionKey: (yield* pick(frame, kind, rows.value))[0].id };
  }
  if (kind === 'declareName') {
    const acceptsName = (id: number) =>
      !checkDeclarationSpelling(frame.state, id, CURRENT_EVALUATOR_VERSION);
    const konamiId = yield* pickCardName(frame, acceptsName);
    const issue = checkDeclarationSpelling(frame.state, konamiId, CURRENT_EVALUATOR_VERSION);
    if (issue) return yield* stopDraft({ ...issue.diagnostic, status: issue.status });
    return { kind, choiceKey, konamiId };
  }
  const scope = frame.phase === 'activation' && kind === 'targets'
    ? { ...choice.selector, forTarget: true } : choice.selector;
  const selector = isMoveCost && subjectSelector ? { ...scope,
    zones: scope.zones.filter(zone => subjectSelector.zones.includes(zone)) } : scope;
  frame.legend = { ...frame.legend, zones: selector.zones };
  const declaredName = getDeclaredChoiceName(frame.choices);
  const bound = frame.phase === 'activation' && frame.link
    ? getTargetMinimum(frame.state, frame.session.catalog, frame.link, choice,
      CURRENT_EVALUATOR_VERSION, declaredName)
    : { ok: true as const, value: choice.minimum };
  if (!bound.ok) return yield* stopDraft({ ...bound.diagnostic, status: bound.status });
  if (!revealCards && selector.zones.includes('deck')) {
    const selection = yield* pickDeckCards(frame, selector, kind, bound.value,
      choice.maximum, subjectSelector);
    return recordCardChoice(frame, choice, selection.cards, selection.fromDeck, selection.selected);
  }
  let candidates = listSelectorCandidates(frame, selector);
  if (isMoveCost && subjectSelector) {
    candidates = candidates.filter(row => selector.zones.includes(row.card.location.zone));
  }
  let { value: minimum } = bound;
  let { maximum } = choice;
  if (frame.phase === 'activation' && selector.relation === 'effectSource'
    && minimum === 1 && maximum === 1 && frame.operations.some(op => op.kind === 'move'
      && op.card.instanceId === frame.source.instanceId && op.reason === 'place'
      && op.cause === 'rule' && (op.to.zone === 'spellTrap' || op.to.zone === 'fieldSpell'))) {
    const source = candidates.find(row => row.id === frame.source.instanceId);
    if (source && !source.diagnostic) {
      return yield* acceptFixedChoice(frame, recordCardChoice(frame, choice, [source.id]));
    }
  }
  if (revealCards) {
    candidates = candidates.filter(row => revealCards.includes(row.id));
    if (status === 'apply') minimum = Math.max(minimum, revealCards.length);
    if (status === 'partial') minimum = Math.max(minimum, 1);
    maximum = Math.min(maximum, revealCards.length);
  }
  const selected = yield* pick(frame, kind, candidates, minimum, maximum);
  const confirmed = yield* confirmDirectSelection(frame, selected.map(row => row.card));
  return recordCardChoice(frame, choice, confirmed.cards, undefined, confirmed.selected);
}

function matchesDraftPresence(frame: EffectFrame, entry: EffectClause, outcome: ClauseOutcome) {
  return matchesPresence(frame.state, outcome, entry, frame.link,
    getRespondedLink(frame.state, frame.link), frame.step.id, CURRENT_EVALUATOR_VERSION,
    frame.session.catalog, getDeclaredChoiceName(frame.choices));
}

function* chooseStatus(frame: EffectFrame, entry: EffectClause, initial: ClauseOutcome,
  revealCards?: readonly InstanceId[]): Walk<Outcome> {
  const canApply = canNegateTarget(frame.state, entry, frame.activation, frame.actor,
    frame.session.catalog);
  if (canApply !== undefined) return canApply ? 'apply' : 'fail';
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
  const materials = entry.capability === 'supported' && entry.action.kind === 'summon'
    ? entry.action.materials : undefined;
  const materialKey = materials?.requiresSource ? undefined : materials?.choiceKey;
  for (const choice of entry.choices) {
    if (choices.some(row => row.choiceKey === choice.key)) continue;
    if (status === 'fail' && choice.key !== entry.subjectChoice && choice.key !== materialKey) {
      continue;
    }
    frame.choices = [...earlier, ...choices];
    const searched = choice.key === subjectKey ? revealCards : undefined;
    const subjectSelector = choice.key === subjectKey && entry.capability === 'supported'
      && 'selector' in entry.action ? entry.action.selector : undefined;
    const isMoveCost = entry.capability === 'supported' && entry.action.kind === 'move'
      && entry.action.cause === 'cost';
    const effective = 'minimum' in choice
      ? { ...choice, selector: bindMaterialSelector(choice.selector, entry, choice.key) }
      : choice;
    const selected = yield* readChoice(frame, effective, searched, status, subjectSelector,
      isMoveCost);
    choices.push(selected);
  }
  frame.choices = status === 'fail' ? earlier : [...earlier, ...choices];
}

function* walkClause(frame: EffectFrame, entry: EffectClause, applied: Set<string>,
  removals: Map<string, NonNullable<ReturnType<typeof getDeckRemoval>>>,
  choices: RecordedChoice[] = []): Walk<ClauseOutcome> {
  const initial = { clauseKey: entry.key, phase: frame.phase, status: 'applied', operations: [],
    choices } as const;
  const reasons = moveMessages.clauseReasons;
  const skip = { ...initial, status: 'skipped', code: 'condition-skipped',
    reason: reasons['condition-skipped'] } as const;
  const { enabled, followup } = readClausePrerequisite(entry, applied,
    entry.requiresApplied ? removals.get(entry.requiresApplied) : undefined, removals.size > 0);
  if (!enabled) return skip;
  const gate = entry.whenOption;
  if (gate) {
    const local = entry.choices.find(choice => choice.key === gate.choiceKey);
    if (local && !choices.some(row => row.choiceKey === local.key)) {
      choices.push(yield* readChoice(frame, local));
    }
    const selected = [...frame.choices, ...choices].find(row => row.choiceKey === gate.choiceKey);
    if (selected?.kind !== 'option') {
      return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
    }
    if (selected.optionKey !== gate.optionKey) return skip;
  }
  const action = entry.capability === 'supported' ? entry.action : undefined;
  if (frame.phase === 'resolution' && action
    && isAdditionProhibited(frame.state, frame.actor, action)) {
    return { ...initial, status: entry.isMandatory ? 'failed' : 'skipped',
      code: 'addition-prohibited', reason: reasons['addition-prohibited'] };
  }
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
    const manual = yield* walkManualList(frame, { frame, entry });
    wasFailed = manual.status === 'failed';
  } else yield* bindAction(frame, entry, choices, revealCards, wasFailed);
  const result = { ...(wasFailed ? failed : initial), operations: frame.clause!.operations };
  if (wasFailed && !getDeckRemoval(result)) frame.choices = earlier;
  return result;
}

/** 発動時の選択を引き継ぎ、指定の段階だけを定義順にたどる。 */
export function* walkClauses(frame: EffectFrame, pending?: ChainState['links'][number]):
  Walk<ClauseOutcome[]> {
  const resolution = pending && classifyLinkResolution(frame.state, pending);
  if (resolution && resolution !== 'normal') {
    const entries = frame.effect.clauses.filter(entry => entry.phase === frame.phase);
    const { code, reason } = describeNegation(resolution, frame.step.id, pending!.link.id);
    return entries.map(({ key, phase }) => ({ clauseKey: key, phase, status: 'skipped',
      code, reason, choices: [], operations: [] }));
  }
  const start = frame.operations.length;
  const { entries, outcomes, applied, removals, dependencies, remember, earlierChoices } =
    yield* prepareClauseWalk(frame, pending);
  for (const entry of entries) {
    frame.clause = { before: [], after: [], operations: [] };
    frame.legend = makeLegend(frame, entry);
    frame.preceding = dependencies.get(entry.requiresApplied ?? '') ?? [];
    const result = yield* walkClause(frame, entry, applied, removals,
      entry === entries[0] ? earlierChoices : undefined);
    outcomes.push(...frame.clause.before, result);
    appendFieldEntries(outcomes, frame.clause.after);
    remember(result);
  }
  frame.operations.splice(start, frame.operations.length - start,
    ...outcomes.flatMap(outcome => outcome.operations));
  return outcomes;
}
