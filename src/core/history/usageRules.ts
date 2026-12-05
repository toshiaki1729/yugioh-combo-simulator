import type { Catalog, EffectDefinition, EffectReference, UsagePolicy }
  from '../catalog/definitions';
import { matchesRecord } from '../decoding/recordEquality';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { areInstanceAliases } from '../operations/deckOrder';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { UsageCommitment, UsageSubject, UsageTransition } from '../operations/operations';
import type { ChainLink, LinkResolution } from './chain';
import type { ExecutableNode } from './history';
import { failNode } from './historyMessages';
import { checkCopyUsage } from './copyUsage';

function getSubject(state: GameState, node: Pick<ExecutableNode, 'actor'>,
  policy: Pick<UsagePolicy, 'key' | 'scope' | 'groupKey'>, effect: EffectReference,
  source?: LocatedCard): UsageSubject | undefined {
  const { scope, key: policyKey } = policy;
  const common = { player: node.actor, policyKey };
  switch (scope) {
    case 'player': return { ...common, scope };
    case 'group': return { ...common, scope, groupKey: policy.groupKey ?? policyKey };
    case 'cardName': {
      const identity = state.cards.find(card => card.instanceId === source?.instanceId)?.identity;
      const konamiId = effect.domain === 'granted' && identity?.kind === 'known'
        ? identity.konamiId : effect.konamiId;
      return { ...common, scope, konamiId };
    }
    case 'instance': return source && { ...common, scope, instanceId: source.instanceId };
    case 'occurrence': return source && isField(source.location) ? { ...common, scope,
      occurrence: { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId } }
      : undefined;
  }
}

function matchesUsageSubject(state: GameState, left: UsageSubject, right: UsageSubject) {
  if (left.scope === 'instance' && right.scope === 'instance') {
    return left.player === right.player && left.policyKey === right.policyKey
      && (left.instanceId === right.instanceId
        || areInstanceAliases(state, left.instanceId, right.instanceId));
  }
  if (left.scope === 'occurrence' && right.scope === 'occurrence') {
    return left.player === right.player && left.policyKey === right.policyKey
      && left.occurrence.occurrenceId === right.occurrence.occurrenceId;
  }
  return matchesRecord(left, right);
}

function matchesSubmittedSubject(state: GameState, expected: UsageSubject | undefined,
  recorded: UsageSubject) {
  if (!expected || !matchesUsageSubject(state, expected, recorded)) return false;
  if (expected.scope !== 'occurrence' || recorded.scope !== 'occurrence') return true;
  const source = expected.occurrence.instanceId;
  const referenced = recorded.occurrence.instanceId;
  return source === referenced || areInstanceAliases(state, source, referenced);
}

type Transition = UsageTransition['transition'];

function getTransitions(consumeOn: UsagePolicy['consumeOn'],
  node: Pick<ExecutableNode, 'lifecycle'>, applied: boolean,
  resolution?: LinkResolution): readonly Transition[] {
  if (node.lifecycle.kind === 'procedure') return ['consume'];
  if (node.lifecycle.kind === 'activate') {
    return consumeOn === 'use' ? ['reserve', 'consume'] : ['reserve'];
  }
  if (consumeOn === 'use') return [];
  if (resolution === 'activationNegated') return ['release'];
  if (consumeOn === 'successfulActivation') return ['confirm'];
  return resolution === 'normal' && applied ? ['consume'] : ['release'];
}

/** 一つの制限について、発動・適用の時点と対象に応じた使用記録を返す。 */
export function getExpectedUsageTransitions(state: GameState,
  node: Pick<ExecutableNode, 'id' | 'actor' | 'lifecycle'>, effect: EffectReference,
  policy: UsagePolicy, applied: boolean, source?: LocatedCard, link?: ChainLink,
  resolution?: LinkResolution): UsageTransition[] | undefined {
  if (!['activate', 'resolve', 'procedure'].includes(node.lifecycle.kind)) return;
  if ((policy.reserveAt === 'procedure') !== (node.lifecycle.kind === 'procedure')) return;
  const subject = getSubject(state, node, policy, effect, source);
  if (!subject) return;
  const commitment = link ? { linkId: link.id } : { procedureNodeId: node.id };
  const { konamiId, effectKey, revision, printedLabel, domain } = effect;
  const pin = { konamiId, effectKey, revision, printedLabel, domain };
  return getTransitions(policy.consumeOn, node, applied, resolution).map(transition =>
    ({ kind: 'usage', transition, subject, commitment, effect: pin }));
}

function updateUsage(state: GameState, subject: UsageSubject, commitment: UsageCommitment,
  policy: UsagePolicy | undefined, transitions: readonly Transition[], node: ExecutableNode) {
  const relevant = state.usages.filter(row => {
    if (policy?.period !== 'duel' && row.turn !== state.turn) return false;
    if (subject.scope === 'group' && row.subject.scope === 'group') {
      return subject.player === row.subject.player && subject.groupKey === row.subject.groupKey;
    }
    return matchesUsageSubject(state, subject, row.subject);
  });
  const current = relevant.find(row => matchesUsageSubject(state, row.subject, subject)
    && row.turn === state.turn && (node.lifecycle.kind !== 'resolve'
      || row.reservations.some(item => matchesRecord(item, commitment))));
  const reservations = [...current?.reservations ?? []];
  let consumed = current?.consumed ?? 0;
  if (policy && node.lifecycle.kind !== 'resolve') {
    const occupied = relevant.reduce((sum, row) => sum + row.reservations.length + row.consumed, 0);
    if (occupied >= policy.limit) {
      return failNode('usage-limit-reached', node.id, ['usageTransitions'], policy.key);
    }
  }
  for (const transition of transitions) {
    if (transition === 'reserve') {
      reservations.push(commitment);
      continue;
    }
    if (node.lifecycle.kind !== 'procedure') {
      const match = reservations.findIndex(item => matchesRecord(item, commitment));
      if (match < 0) return failNode('usage-transition-invalid', node.id, ['usageTransitions']);
      reservations.splice(match, 1);
    }
    if (transition !== 'release') consumed++;
  }
  const updated = { subject: current?.subject ?? subject, turn: state.turn,
    reservations, consumed };
  state.usages = current ? state.usages.map(row => row === current ? updated : row)
    : [...state.usages, updated];
}

// 定義がなくても、記録された使用とその予約元は後続の手順で参照する。
function applyUnverifiedUsages(state: GameState, node: ExecutableNode,
  records: readonly UsageTransition[], commitment: UsageCommitment, link?: ChainLink,
  resolution?: LinkResolution, permissionLink?: ChainLink) {
  const at = ['usageTransitions'];
  const point = node.lifecycle;
  const previous = link && state.history?.find(step => step.nodeId === link.committedAt);
  const refs = [...node.versions.definitions, ...node.clauses.flatMap(c => c.effect ?? [])];
  const counting = ['use', 'successfulActivation', 'application'] as const;
  const groups: UsageTransition[][] = [];
  for (const record of records) {
    const { effect, subject } = record;
    const wasReserved = previous?.usageTransitions.some(r => r.transition === 'reserve'
      && matchesRecord(r.effect, effect) && matchesUsageSubject(state, r.subject, subject));
    if (point.kind === 'resolve' && previous && !wasReserved) {
      return failNode('usage-transition-invalid', node.id, at);
    }
    if (!matchesRecord(effect, link?.effect) && !matchesRecord(effect, permissionLink?.effect)
      && !wasReserved && !refs.some(ref => matchesRecord(ref, effect))) {
      return failNode('usage-transition-invalid', node.id, at);
    }
    const summon = node.clauses.flatMap(c => c.operations).find(op => op.kind === 'summon');
    const source = matchesRecord(effect, permissionLink?.effect) ? permissionLink?.source
      : link?.source ?? summon?.card;
    const expected = getSubject(state, node, { ...subject, key: subject.policyKey }, effect,
      source);
    if (!matchesSubmittedSubject(state, expected, subject)) {
      return failNode('usage-transition-invalid', node.id, at);
    }
    const group = groups.find(([first]) => matchesRecord(first.effect, effect)
      && first.subject.policyKey === subject.policyKey);
    if (group && !matchesUsageSubject(state, group[0].subject, subject)) {
      return failNode('usage-transition-invalid', node.id, at);
    }
    if (group) group.push(record);
    else groups.push([record]);
  }
  for (const group of groups) {
    const [{ effect, subject }] = group;
    const applied = node.clauses.some(c => c.operations.length
      && matchesRecord(c.effect ?? link?.effect, effect));
    const recorded = group.map(record => record.transition);
    if (!counting.some(policy => matchesRecord(recorded,
      getTransitions(policy, node, applied, resolution)))) {
      return failNode('usage-transition-invalid', node.id, at);
    }
    const failure = updateUsage(state, subject, commitment, undefined, recorded, node);
    if (failure) return failure;
  }
}

/** リンクまたは召喚手順ごとに、必要な回数の変更と記録の両方を照合する。 */
export function applyUsageRules(state: GameState, node: ExecutableNode, catalog: Catalog,
  definitions: readonly EffectDefinition[], main?: EffectDefinition, link?: ChainLink,
  resolution?: LinkResolution, permissionLink?: ChainLink) {
  const point = node.lifecycle;
  const at = ['usageTransitions'];
  const supplied = node.usageTransitions.map((record, index) =>
    ({ record, index, def: findEffectDefinition(catalog, record.effect) }));
  const commitment = link ? { linkId: link.id } : { procedureNodeId: node.id };
  const invalid = supplied.find(({ record }) => (!link && point.kind !== 'procedure')
    || !matchesRecord(record.commitment, commitment));
  if (invalid) return failNode('usage-transition-invalid', node.id, [...at, invalid.index]);
  const missing = supplied.filter(use => !use.def).map(use => use.record);
  const unverified = applyUnverifiedUsages(state, node, missing, commitment, link, resolution,
    permissionLink);
  if (unverified) return unverified;
  const used = new Set<number>();
  for (const def of definitions) {
    if (!['activate', 'resolve', 'procedure'].includes(point.kind)) continue;
    const outcomes = node.clauses.filter(c =>
      (c.effect ? findEffectDefinition(catalog, c.effect) : main) === def);
    const summon = outcomes.flatMap(c => c.operations).find(op => op.kind === 'summon');
    const source = permissionLink && def === findEffectDefinition(catalog, permissionLink.effect)
      ? permissionLink.source : link?.source ?? summon?.card;
    for (const policy of def.usage) {
      const records = supplied.filter(use => use.def === def
        && use.record.subject.policyKey === policy.key);
      const applied = outcomes.some(clause => clause.operations.length > 0);
      const expected = getExpectedUsageTransitions(state, node, def, policy, applied, source,
        link, resolution);
      if (!expected || expected.length !== records.length) {
        return failNode('usage-transition-invalid', node.id, at);
      }
      const invalid = records.find(({ record }, index) =>
        record.transition !== expected[index].transition
        || !matchesSubmittedSubject(state, expected[index].subject, record.subject));
      if (invalid) return failNode('usage-transition-invalid', node.id, [...at, invalid.index]);
      records.forEach(use => used.add(use.index));
      if (!expected.length) continue;
      const failure = checkCopyUsage(state, node, source, policy)
        ?? updateUsage(state, expected[0].subject, commitment, policy,
          expected.map(record => record.transition), node);
      if (failure) return failure;
    }
  }
  const extra = supplied.find(use => use.def && !used.has(use.index));
  if (extra) return failNode('usage-transition-invalid', node.id, [...at, extra.index]);
  if (point.kind === 'resolve' && state.usages.some(row =>
    row.reservations.some(item => matchesRecord(item, commitment)))) {
    return failNode('usage-transition-invalid', node.id, at);
  }
}
