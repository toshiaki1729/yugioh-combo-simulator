import type { Catalog, EffectReference } from '../catalog/definitions';
import type { InstanceId, OccurrenceId } from '../identifiers';
import { applyOperations } from '../operations/applyOperations';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import type { LinkResolution } from './chain';
import type { ClauseOutcome, ExecutableNode } from './history';
import { hasRecordedInstance } from './applyPremises';
import { describeAppliedClause, failNode, matchesNegationReason } from './historyMessages';

function checkClause(state: GameState, node: ExecutableNode, index: number,
  catalog: Catalog, linkEffect: EffectReference | undefined, resolution: LinkResolution | undefined,
  results: ReadonlySet<InstanceId>) {
  const clause = node.clauses[index];
  const { clauseKey, phase, status } = clause;
  const path = ['clauses', index];
  const point = node.lifecycle.kind;
  const phases = { activate: 'activation', resolve: 'resolution', procedure: 'procedure',
    pass: null, closeChain: 'chainClose' } as const;
  const expected = phases[point];
  const effect = clause.effect ?? linkEffect;
  const effectDefinition = effect && findEffectDefinition(catalog, effect);
  const definitions = effectDefinition?.clauses;
  const definition = definitions?.find(entry => entry.key === clauseKey);
  if (phase !== expected || (definition && definition.phase !== phase)) {
    return failNode('clause-phase-invalid', node.id, path, clauseKey, clauseKey);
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
  const required = definitions?.find(entry => entry.key === definition?.requiresApplied);
  if (status === 'applied' && required?.phase === phase) {
    const satisfied = node.clauses.slice(0, index).some(previous => {
      const reference = previous.effect ?? linkEffect;
      return previous.clauseKey === required.key && previous.status === 'applied'
        && reference && findEffectDefinition(catalog, reference) === effectDefinition;
    });
    if (!satisfied) return failNode('clause-outcome-invalid', node.id, path, clauseKey, clauseKey);
  }
  for (const [choiceIndex, choice] of clause.choices.entries()) {
    const bindings = definitions?.filter(entry =>
      entry.choices.some(candidate => candidate.key === choice.choiceKey));
    if (bindings?.length && bindings.every(entry => entry.phase !== phase)) {
      return failNode('clause-phase-invalid', node.id, [...path, 'choices', choiceIndex],
        clauseKey, clauseKey);
    }
    if (!('cards' in choice)) continue;
    const missing = choice.cards.find(id => !hasRecordedInstance(state, id) && !results.has(id));
    if (missing) {
      return failNode('history-card-missing', node.id, [...path, 'choices', choiceIndex],
        missing, clauseKey);
    }
  }
}

// すでに場を離れたカードや、同じ個体の再登場には終了時の移動を適用しない。
function checkChainCleanup(state: GameState, node: ExecutableNode) {
  const outstanding = new Map<OccurrenceId, InstanceId>();
  for (const { cleanupSource } of state.chain!.links) {
    if (!cleanupSource) continue;
    const { instanceId, occurrenceId } = cleanupSource;
    const location = state.cards.find(card => card.instanceId === instanceId)?.location;
    if (location && isField(location) && location.occurrenceId === occurrenceId) {
      outstanding.set(occurrenceId, instanceId);
    }
  }
  for (const [index, clause] of node.clauses.entries()) {
    const path = ['clauses', index];
    const key = clause.clauseKey;
    if (clause.status !== 'applied' || clause.effect || clause.choices.length) {
      return failNode('clause-outcome-invalid', node.id, path, key, key);
    }
    for (const [offset, operation] of clause.operations.entries()) {
      const at = [...path, 'operations', offset];
      if (operation.kind !== 'move' || operation.cause !== 'rule') {
        return failNode('clause-outcome-invalid', node.id, at, key, key);
      }
      const { instanceId, location } = operation.card;
      if (!isField(location) || outstanding.get(location.occurrenceId) !== instanceId
        || isField(operation.to)) {
        return failNode('chain-cleanup-unbound', node.id, at, instanceId, key);
      }
      outstanding.delete(location.occurrenceId);
    }
  }
  const [missing] = outstanding.values();
  if (missing) return failNode('chain-cleanup-missing', node.id, ['clauses'], missing);
}

/** 節をまたぐ素材の移動も一手として確定し、失敗の位置を元の節に戻す。 */
export function applyClauses(state: GameState, node: ExecutableNode, catalog: Catalog,
  resolution: LinkResolution | undefined) {
  const point = node.lifecycle;
  let effect;
  if (point.kind === 'activate') effect = point.link.effect;
  if (point.kind === 'resolve') {
    effect = state.chain?.links.find(entry => entry.link.id === point.linkId)?.link.effect;
  }
  const outcomes: ClauseOutcome[] = [];
  const results = new Set<InstanceId>();
  const operations = [];
  const positions = [];
  for (const [index, clause] of node.clauses.entries()) {
    const failure = checkClause(state, node, index, catalog, effect, resolution, results);
    if (failure) return failure;
    for (const [offset, operation] of clause.operations.entries()) {
      operations.push(operation);
      positions.push({ index, offset, clauseKey: clause.clauseKey });
      if (operation.kind === 'draw' || operation.kind === 'banishTop') {
        operation.results.forEach(result => {
          if (result.kind === 'unknown') results.add(result.resultId);
        });
      }
    }
    outcomes.push(clause.status === 'applied' && !clause.reason?.trim()
      ? { ...clause, reason: describeAppliedClause(clause.clauseKey) } : clause);
  }
  if (point.kind === 'closeChain') {
    const failure = checkChainCleanup(state, node);
    if (failure) return failure;
  }
  const reduced = applyOperations(state, operations, { catalog, nodeId: node.id, path: [] });
  if (!reduced.ok) {
    const [index, ...suffix] = reduced.diagnostic.path;
    const position = typeof index === 'number' ? positions[index] : undefined;
    if (!position) return reduced;
    const { clauseKey, offset } = position;
    return { ...reduced, diagnostic: { ...reduced.diagnostic, clauseKey,
      path: ['clauses', position.index, 'operations', offset, ...suffix] } };
  }
  return { ...reduced, clauses: outcomes };
}
