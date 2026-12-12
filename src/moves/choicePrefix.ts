import { prepareRecordedOperands, applyRecordedDeckChoice, assumeDeckIdentity, findEffectDefinition,
  getDeckRemoval,
  getSharedChoicePremises, locateDeckIdentitySelection, rebindChoiceClause,
  type BranchPremise, type ChainState, type EffectClause,
  type ClauseOutcome, type RecordedChoice } from '../core';
import type { EffectFrame } from './effectCandidates';
import { draftProblem, stopDraft } from './draftQuestions';
import { applyPreviewOperation } from './previewOperation';

/** 分岐する節より前の結果をそのまま使い、所在・選択・依存条件を元の時点に戻す。 */
export function* prepareClauseWalk(frame: EffectFrame, pending?: ChainState['links'][number]) {
  const entries = frame.effect.clauses.filter(entry => entry.phase === frame.phase);
  const applied = new Set(pending?.appliedActivationClauses);
  const removals = new Map<string, NonNullable<ReturnType<typeof getDeckRemoval>>>();
  const dependencies = new Map<string, ClauseOutcome['operations']>();
  const outcomes: ClauseOutcome[] = [];
  function remember(outcome: ClauseOutcome) {
    const key = outcome.clauseKey;
    const removal = getDeckRemoval(outcome);
    if (removal) removals.set(key, removal);
    if (outcome.status !== 'applied') return;
    applied.add(key);
    dependencies.set(key, [...frame.preceding, ...outcome.operations]);
  }
  const fork = frame.choiceFork;
  const earlierChoices: RecordedChoice[] = [];
  const context = { entries, outcomes, applied, removals, dependencies, remember, earlierChoices };
  if (!fork) return context;
  const node = fork.record.executable;
  const forkIndex = node.clauses.findIndex(row => row.clauseKey === fork.clause.clauseKey
    && row.choices.some(value => value.choiceKey === fork.choice.choiceKey));
  const forkPosition = fork.clause.choices.findIndex(row =>
    row.choiceKey === fork.choice.choiceKey);
  const shared = getSharedChoicePremises(node, forkIndex, forkPosition);
  function rememberPremise(premise: Extract<BranchPremise, { kind: 'assumeDeckIdentity' }>) {
    if (frame.identityPremises.includes(premise)) return;
    // 適用は選択の時点でも、子の記録には親と同じ順番で残す。
    const order = shared.indexOf(premise);
    const later = frame.identityPremises.findIndex(saved => shared.indexOf(saved) > order);
    if (later < 0) frame.identityPremises.push(premise);
    else frame.identityPremises.splice(later, 0, premise);
  }
  function* confirmChoices(index: number, count: number, entry?: EffectClause) {
    for (let i = 0; i < count; i++) {
      const result = applyRecordedDeckChoice(frame.state, node, index, i, frame.session.catalog,
        frame.identityPremises, entry);
      if (!result.ok) return yield* stopDraft({ ...result.diagnostic, status: result.status });
      result.premises.forEach(rememberPremise);
      frame.state = result.value;
    }
  }
  function* applyPrefixOperations(index: number, row: ClauseOutcome, entry?: EffectClause) {
    for (const [offset, op] of row.operations.entries()) {
      const result = prepareRecordedOperands(frame.state, node, index, offset, catalog);
      if (!result.ok) return yield* stopDraft({ ...result.diagnostic, status: result.status });
      result.premises.forEach(rememberPremise);
      frame.state = result.value;
      yield* applyPreviewOperation(frame, op, entry);
    }
  }
  const catalog = frame.session.catalog;
  for (const premise of shared) {
    if (premise.kind !== 'assumeDeckIdentity' || premise.selection?.choiceKey !== undefined
      || locateDeckIdentitySelection(node, premise)?.offset !== undefined
      || frame.identityPremises.includes(premise)) continue;
    const state = assumeDeckIdentity(frame.state, premise, catalog, node.versions.evaluator);
    if (!state) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
    rememberPremise(premise);
    frame.state = state;
  }
  const position = entries.findIndex(entry => entry.key === fork.clause.clauseKey
    && entry.choices.some(row => row.key === fork.choice.choiceKey));
  if (position < 0 || (fork.clause.effect
    && findEffectDefinition(catalog, fork.clause.effect) !== frame.effect)) return context;
  const prefix = node.clauses.slice(0, forkIndex);
  // 補助定義の外の処理は、呼び出し元の入力ですでに適用している。
  for (const [index, original] of prefix.entries()) {
    const row = rebindChoiceClause(original, fork.record.executable.id, frame.step.id);
    const definition = row.effect && findEffectDefinition(catalog, row.effect);
    if (fork.clause.effect && definition !== frame.effect) continue;
    const isOwn = !definition || definition === frame.effect;
    const entry = (definition ?? frame.effect).clauses.find(item => item.key === row.clauseKey);
    yield* confirmChoices(index, row.choices.length, entry);
    frame.preceding = dependencies.get(entry?.requiresApplied ?? '') ?? [];
    yield* applyPrefixOperations(index, row, entry);
    outcomes.push(row);
    if (isOwn) {
      remember(row);
      if (row.status === 'applied' || getDeckRemoval(row)) frame.choices.push(...row.choices);
    } else (frame.auxiliary ??= new Set()).add(definition);
    if (entry?.capability === 'unsupported' && row.status !== 'skipped') {
      frame.manual.needsNotes = true;
    }
    for (const choice of row.choices) {
      if ('cards' in choice) choice.cards.forEach(id => frame.selectedInstances.add(id));
    }
  }
  // 名前やデッキの選び方は記録に残らないため、同じ節の確定済みの選択は個体で引き継ぐ。
  for (const choice of fork.clause.choices) {
    if (choice.choiceKey === fork.choice.choiceKey) break;
    earlierChoices.push(choice);
    if ('cards' in choice) choice.cards.forEach(id => frame.selectedInstances.add(id));
  }
  yield* confirmChoices(forkIndex, earlierChoices.length, entries[position]);
  return { ...context, entries: entries.slice(position) };
}
