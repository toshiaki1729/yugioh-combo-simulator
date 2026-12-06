import type { EffectClause, EffectDefinition } from '../catalog/definitions';
import type { LinkResolution } from './chain';
import type { ClauseOutcome, ExecutableNode } from './history';
import { failNode, matchesNegationReason } from './historyMessages';

/** 記録の段階・成否・選択が同じ節に属することを確かめる。 */
export function checkClauseShape(node: ExecutableNode, index: number,
  effect: EffectDefinition | undefined, definition: EffectClause | undefined,
  expected: ClauseOutcome['phase'] | null, resolution?: LinkResolution) {
  const clause = node.clauses[index];
  const { clauseKey, phase, status } = clause;
  const path = ['clauses', index];
  if (phase !== expected || (definition && definition.phase !== phase)) {
    return failNode('clause-phase-invalid', node.id, path, clauseKey, clauseKey);
  }
  if (effect && (status === 'applied' || clause.operations.length)
    && !effect.timing.phases.includes(node.phase)) {
    return failNode('effect-timing-invalid', node.id, path, node.id, clauseKey);
  }
  if (phase === 'turnEnd' && (status !== 'applied' || clause.effect || clause.choices.length
    || clause.operations.some(op => op.kind !== 'expireRestriction'))) {
    return failNode('clause-outcome-invalid', node.id, path, clauseKey, clauseKey);
  }
  const skipped = status === 'skipped';
  const invalidResult = (skipped && clause.operations.length > 0)
    || (status === 'failed' && phase !== 'resolution')
    || (status !== 'applied' && (!clause.reason.trim() || !clause.code.trim()
      || !matchesNegationReason(clause.code, resolution)));
  const negated = resolution && resolution !== 'normal';
  if (invalidResult || (negated && (!skipped || clause.choices.length > 0))) {
    return failNode('clause-outcome-invalid', node.id, path, clauseKey, clauseKey);
  }
  for (const [choiceIndex, choice] of clause.choices.entries()) {
    const bindings = effect?.clauses.filter(entry =>
      entry.choices.some(candidate => candidate.key === choice.choiceKey));
    if (bindings?.length && bindings.every(entry => entry.phase !== phase)) {
      return failNode('clause-phase-invalid', node.id, [...path, 'choices', choiceIndex],
        clauseKey, clauseKey);
    }
  }
}

