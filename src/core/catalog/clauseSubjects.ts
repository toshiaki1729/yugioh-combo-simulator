import type { ClauseAction, EffectClause, EffectDefinition } from './definitions';

/** 処理する個体を選んだ項目を、素材の選択と区別する。 */
export function listClauseSubjects<Choice extends { kind: string }>(
  action: ClauseAction | undefined, subject: string | undefined, earlier: readonly Choice[],
  local: readonly Choice[], getKey: (choice: Choice) => string,
): readonly Choice[] {
  if (subject) return [...earlier, ...local].filter(choice => getKey(choice) === subject);
  return local.filter(choice => (choice.kind === 'cards' || choice.kind === 'targets')
    && !(action?.kind === 'summon' && getKey(choice) === action.materials?.choiceKey));
}

/** 解決節が参照できる選択の定義と、選択が行われる節を読む。 */
export function listProcessSubjects(effect: EffectDefinition,
  entry: Extract<EffectClause, { capability: 'supported' }>, subject = entry.subjectChoice) {
  const index = effect.clauses.indexOf(entry);
  const choices = (clause: EffectClause) =>
    clause.choices.map(choice => ({ ...choice, clauseKey: clause.key, phase: clause.phase }));
  const earlier = effect.clauses.flatMap((row, position) => row.phase === 'activation'
    || (row.phase === 'resolution' && position < index) ? choices(row) : []);
  return listClauseSubjects(entry.action, subject, earlier, choices(entry),
    choice => choice.key);
}

/** 同じ効果の解決で処理する節を読む。 */
export function findResolutionClause(effect: EffectDefinition, key: string) {
  return effect.clauses.find((row): row is Extract<EffectClause, { capability: 'supported' }> =>
    row.key === key && row.phase === 'resolution' && row.capability === 'supported');
}
