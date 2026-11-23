import type { EffectClause, EffectDefinition } from '../catalog/definitions';
import type { InstanceId, NodeId, OccurrenceId } from '../identifiers';
import type { GameState } from '../state/gameState';
import type { Location } from '../state/cards';
import { isField } from '../state/locations';
import { getOperationSubject } from './bindActions';
import type { ActivationChoices } from './chain';
import type { ClauseOutcome } from './history';
import { failNode } from './historyMessages';
import type { Diagnostic } from '../judgment/judgment';

/** 同じ発動でも、前の節のコストとこの節の操作の間に対象を選ぶ。 */
export function recordActivationChoices(state: GameState, clause: ClauseOutcome):
  ActivationChoices {
  const { clauseKey, choices, effect } = clause;
  const targets = new Set(choices.flatMap(choice => choice.kind === 'targets' ? choice.cards : []));
  const targetLocations = state.cards.filter(card => targets.has(card.instanceId))
    .map(({ instanceId, location }) => ({ instanceId, location }));
  return { clauseKey, choices, ...(effect && { effect }),
    ...(targets.size && { targetLocations }) };
}

type Operation = ClauseOutcome['operations'][number];
interface TargetUse {
  id: InstanceId;
  occurrence?: OccurrenceId;
  choiceKey?: string;
  path: Diagnostic['path'];
}

function getTargetUses(operation: Operation, entry: EffectClause) {
  const uses: TargetUse[] = [];
  const id = getOperationSubject(operation);
  const materials = entry.capability === 'supported' && entry.action.kind === 'summon'
    ? entry.action.materials : undefined;
  const hasLocalSubject = !entry.subjectChoice && entry.choices.some(choice =>
    (choice.kind === 'cards' || choice.kind === 'targets') && choice.key !== materials?.choiceKey);
  if (id && !hasLocalSubject) {
    let occurrence: OccurrenceId | undefined;
    if ('card' in operation && isField(operation.card.location)) {
      occurrence = operation.card.location.occurrenceId;
    }
    if (operation.kind === 'negateInstance') occurrence = operation.occurrence.occurrenceId;
    let field = 'card';
    if (operation.kind === 'negateInstance') field = 'occurrence';
    if (operation.kind === 'detach') field = 'material';
    uses.push({ id, occurrence, choiceKey: entry.subjectChoice, path: [field] });
  }
  if ('host' in operation) {
    uses.push({ id: operation.host.instanceId, occurrence: operation.host.occurrenceId,
      path: ['host'] });
  }
  if (operation.kind === 'summon' && materials) {
    for (const [index, { card }] of operation.materials.entries()) {
      uses.push({ id: card.instanceId, choiceKey: materials.choiceKey,
        occurrence: isField(card.location) ? card.location.occurrenceId : undefined,
        path: ['materials', index, 'card'] });
    }
  }
  return uses;
}

const fieldZones: readonly Location['zone'][] = [
  'monster', 'extraMonster', 'spellTrap', 'fieldSpell',
];

/** 発動時に対象とした登場だけを解決する。古い盤面では所在を推測しない。 */
export function checkActivationTargets(activation: readonly ActivationChoices[],
  definition: EffectDefinition, entry: EffectClause, operation: Operation,
  nodeId: NodeId, path: Diagnostic['path']) {
  let unknown;
  for (const use of getTargetUses(operation, entry)) {
    for (const group of activation) {
      const selected = group.choices.find(choice => choice.kind === 'targets'
        && (!use.choiceKey || choice.choiceKey === use.choiceKey) && choice.cards.includes(use.id));
      if (!selected) continue;
      const saved = group.targetLocations?.find(card => card.instanceId === use.id);
      const choice = definition.clauses.find(clause => clause.key === group.clauseKey)
        ?.choices.find(choice => choice.key === selected.choiceKey);
      const at = [...path, ...use.path];
      if (saved && choice?.kind === 'targets'
        && !choice.selector.zones.includes(saved.location.zone)) {
        return failNode('clause-choice-invalid', nodeId, at, group.clauseKey, entry.key);
      }
      if (saved && isField(saved.location) && saved.location.occurrenceId !== use.occurrence) {
        return failNode('target-occurrence-mismatch', nodeId, at, use.id, entry.key);
      }
      if (saved) continue;
      const couldBeFieldTarget = choice?.kind !== 'targets'
        || choice.selector.zones.some(zone => fieldZones.includes(zone));
      if (!couldBeFieldTarget) continue;
      unknown ??= failNode('target-occurrence-unknown', nodeId, at, use.id, entry.key);
    }
  }
  return unknown;
}
