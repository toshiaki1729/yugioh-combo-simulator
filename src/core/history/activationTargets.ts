import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import type { InstanceId, NodeId, OccurrenceId } from '../identifiers';
import type { GameState } from '../state/gameState';
import type { Location } from '../state/cards';
import { isField, matchesLocation } from '../state/locations';
import { getOperationSubject, matchesRecordedAction } from './bindActions';
import { getChoiceDeckPlayer, type ActivationChoices, type ChainLink } from './chain';
import type { ClauseOutcome, ExecutableNode } from './history';
import { getCertainDeckOrigin } from '../state/assumeDeckIdentity';
import { failNode } from './historyMessages';
import { applyRecordedDeckChoice } from './applyPremises';
import { usesResponseRules } from './history';
import type { Diagnostic } from '../judgment/judgment';

/** 同じ発動でも、前の節のコストとこの節の操作の間に対象を選ぶ。 */
export function recordActivationChoices(state: GameState, clause: ClauseOutcome,
  premises: ExecutableNode['premises']): ActivationChoices {
  const { clauseKey, choices, effect } = clause;
  const targets = new Set(choices.flatMap(choice => choice.kind === 'targets' ? choice.cards : []));
  const locations = new Map(state.cards.filter(card => targets.has(card.instanceId))
    .map(card => [card.instanceId, card.location]));
  for (const choice of choices) {
    if (choice.kind !== 'targets') continue;
    for (const [i, id] of choice.cards.entries()) {
      const player = getChoiceDeckPlayer(choice.fromDeck, i);
      if (player) locations.set(id, { zone: 'deck', player });
    }
  }
  const targetLocations = [...locations].map(([instanceId, location]) =>
    ({ instanceId, location }));
  for (const premise of premises) {
    if (premise.kind !== 'assumeDeckIdentity' || !targets.has(premise.instanceId)
      || targetLocations.some(card => card.instanceId === premise.instanceId)) continue;
    const origin = getCertainDeckOrigin(state, premise.instanceId);
    if (origin) targetLocations.push(origin);
  }
  return { clauseKey, choices, ...(effect && { effect }),
    ...(targets.size && { targetLocations }) };
}

/** 選んだ時点の仮定を使い、解決時にも参照する発動時の選択を記録する。 */
export function prepareClauseChoices(state: GameState, node: ExecutableNode, index: number,
  catalog: Catalog, suppliesPrerequisite: boolean | undefined, activation: ActivationChoices[]) {
  const clause = node.clauses[index];
  if (usesResponseRules(node.versions.evaluator)) {
    for (const position of clause.choices.keys()) {
      const confirmed = applyRecordedDeckChoice(state, node, index, position, catalog);
      if (!confirmed.ok) return confirmed;
      if (state !== confirmed.value) Object.assign(state, confirmed.value);
    }
  }
  if (node.lifecycle.kind === 'activate' && clause.status === 'applied'
    && (clause.choices.length || suppliesPrerequisite)) {
    activation.push(recordActivationChoices(state, clause, node.premises));
  }
}

type Operation = ClauseOutcome['operations'][number];
interface TargetUse {
  id: InstanceId;
  occurrence?: OccurrenceId;
  location?: Location;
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
    let location = 'card' in operation ? operation.card.location : undefined;
    if (operation.kind === 'detach') location = { zone: 'material', host: operation.host };
    uses.push({ id, occurrence, location,
      choiceKey: entry.subjectChoice, path: [field] });
  }
  if ('host' in operation) {
    uses.push({ id: operation.host.instanceId, occurrence: operation.host.occurrenceId,
      path: ['host'] });
  }
  if (operation.kind === 'summon' && materials) {
    for (const [index, { card }] of operation.materials.entries()) {
      uses.push({ id: card.instanceId, location: card.location, choiceKey: materials.choiceKey,
        occurrence: isField(card.location) ? card.location.occurrenceId : undefined,
        path: ['materials', index, 'card'] });
    }
  }
  return uses;
}

const fieldZones: readonly Location['zone'][] = [
  'monster', 'extraMonster', 'spellTrap', 'fieldSpell',
];

function matchesTargetAfterMoves(original: Location, use: TargetUse, moves: readonly Operation[]) {
  let expected = original;
  for (const move of moves) {
    if (!('card' in move) || !('to' in move) || move.card.instanceId !== use.id) continue;
    const origin = move.card.location;
    const matches = isField(expected) && isField(origin)
      ? expected.occurrenceId === origin.occurrenceId : matchesLocation(expected, origin);
    if (matches) expected = move.to;
  }
  if (isField(expected)) return expected.occurrenceId === use.occurrence;
  return !!use.location && matchesLocation(expected, use.location);
}

/** 発動時に対象とした登場だけを解決する。古い盤面では所在を推測しない。 */
export function checkActivationTargets(activation: readonly ActivationChoices[],
  definition: EffectDefinition, entry: EffectClause, operation: Operation,
  nodeId: NodeId, path: Diagnostic['path'], priorMoves: readonly Operation[]) {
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
      if (saved && !matchesTargetAfterMoves(saved.location, use, priorMoves)) {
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

/** 操作が定義と発動時の対象に合うかを確認し、未確認の対象より矛盾を優先する。 */
export function checkBoundOperations(node: ExecutableNode, index: number, catalog: Catalog,
  definition: EffectDefinition, entry: EffectClause, respondedLink: ChainLink | undefined,
  activation: readonly ActivationChoices[] | undefined, moves: readonly Operation[],
  cleanup: ReadonlySet<Operation>) {
  let unknown;
  for (const [offset, operation] of node.clauses[index].operations.entries()) {
    if (cleanup.has(operation)) continue;
    const path = ['clauses', index, 'operations', offset];
    if (entry.capability === 'supported' && !matchesRecordedAction(
      entry.action, operation, node.actor, catalog, definition, entry.key, respondedLink)) {
      return failNode('clause-operation-invalid', node.id, path, entry.key, entry.key);
    }
    if (!activation?.length) continue;
    const issue = checkActivationTargets(activation, definition, entry, operation, node.id, path,
      moves);
    if (issue && issue.status !== '情報不足') return issue;
    unknown ??= issue;
  }
  return unknown;
}
