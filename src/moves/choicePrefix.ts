import { findEffectDefinition, getDeckRemoval, rebindChoiceClause, type ChainState,
  type ClauseOutcome, type RecordedChoice } from '../core';
import type { EffectFrame } from './effectCandidates';
import { applyPreviewOperation } from './previewOperation';

/** 分岐する節より前の結果をそのまま使い、所在・選択・依存条件を元の時点に戻す。 */
export function* prepareClauseWalk(frame: EffectFrame, pending?: ChainState['links'][number]) {
  const entries = frame.effect.clauses.filter(entry => entry.phase === frame.phase);
  const applied = new Set(pending?.appliedActivationClauses);
  const previous = new Map<string, ClauseOutcome>();
  const dependencies = new Map<string, ClauseOutcome['operations']>();
  const outcomes: ClauseOutcome[] = [];
  function remember(outcome: ClauseOutcome) {
    const key = outcome.clauseKey;
    previous.set(key, outcome);
    if (outcome.status !== 'applied') return;
    applied.add(key);
    dependencies.set(key, [...frame.preceding, ...outcome.operations]);
  }
  const fork = frame.choiceFork;
  const earlierChoices: RecordedChoice[] = [];
  const context = { entries, outcomes, applied, previous, dependencies, remember, earlierChoices };
  if (!fork) return context;
  const position = entries.findIndex(entry => entry.key === fork.clause.clauseKey
    && entry.choices.some(row => row.key === fork.choice.choiceKey));
  const catalog = frame.session.catalog;
  if (position < 0 || (fork.clause.effect
    && findEffectDefinition(catalog, fork.clause.effect) !== frame.effect)) return context;
  const clauses = fork.record.executable.clauses;
  const prefix = clauses.slice(0, clauses.findIndex(row => row.clauseKey === fork.clause.clauseKey
    && row.choices.some(value => value.choiceKey === fork.choice.choiceKey)));
  // 補助定義の外の処理は、呼び出し元の入力ですでに適用している。
  for (const original of prefix) {
    const row = rebindChoiceClause(original, fork.record.executable.id, frame.step.id);
    const definition = row.effect && findEffectDefinition(catalog, row.effect);
    if (fork.clause.effect && definition !== frame.effect) continue;
    const isOwn = !definition || definition === frame.effect;
    const entry = (definition ?? frame.effect).clauses.find(item => item.key === row.clauseKey);
    frame.preceding = dependencies.get(entry?.requiresApplied ?? '') ?? [];
    for (const op of row.operations) yield* applyPreviewOperation(frame, op, entry);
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
  return { ...context, entries: entries.slice(position) };
}
