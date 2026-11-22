import type {
  CardIdentity, CardOutcome, DeckKnowledge, HistoryNode, InstanceId, LocatedCard, Location,
  NodeId, RecordedOperation, RouteArchive, UsageSubject,
} from '../../../src/core';

function getLocationReferences(location: Location): InstanceId[] {
  return location.zone === 'material' ? [location.host.instanceId] : [];
}

function getLocatedReferences(card: LocatedCard): InstanceId[] {
  return [card.instanceId, ...getLocationReferences(card.location)];
}

function getIdentityReferences(identity: CardIdentity): readonly InstanceId[] {
  return identity.kind === 'unresolved' ? identity.candidates : [];
}

function getUsageReferences(subject: UsageSubject): InstanceId[] {
  switch (subject.scope) {
    case 'player':
    case 'group':
    case 'cardName': return [];
    case 'instance': return [subject.instanceId];
    case 'occurrence': return [subject.occurrence.instanceId];
  }
}

function getOutcomeReferences(outcome: CardOutcome): InstanceId[] {
  if (outcome.kind === 'unknown') return [...outcome.candidates];
  return [outcome.instanceId];
}

function getOrderReferences(order: DeckKnowledge): InstanceId[] {
  return [...order.knownTop, ...order.knownBottom, ...order.unordered];
}

function getOperationReferences(operation: RecordedOperation): InstanceId[] {
  switch (operation.kind) {
    case 'move':
      return [...getLocatedReferences(operation.card), ...getLocationReferences(operation.to)];
    case 'summon':
      return [...getLocatedReferences(operation.card),
        ...operation.materials.flatMap(({ card, to }) => [
          ...getLocatedReferences(card), ...getLocationReferences(to),
        ]),
      ];
    case 'attach': return [...getLocatedReferences(operation.card), operation.host.instanceId];
    case 'detach':
      return [operation.material, operation.host.instanceId, ...getLocationReferences(operation.to)];
    case 'reveal': return [
      ...getLocatedReferences(operation.card), ...(operation.observedInstanceId ? [operation.observedInstanceId] : []),
    ];
    case 'banishTop':
    case 'draw': return operation.results.flatMap(getOutcomeReferences);
    case 'shuffle': return operation.order ? getOrderReferences(operation.order) : [];
    case 'negateInstance': return [operation.occurrence.instanceId];
    case 'applyRestriction': return getLocatedReferences(operation.restriction.source);
    case 'usage': return getUsageReferences(operation.subject);
    case 'declareName':
    case 'payLifePoints':
    case 'negateActivation':
    case 'negateEffect':
    case 'expireRestriction': return [];
  }
}

function findMissingNodeReferences({ executable, historical }: HistoryNode, available: Set<InstanceId>) {
  const missing = new Set<InstanceId>();
  function check(references: readonly InstanceId[]) {
    for (const id of references) {
      if (!available.has(id)) missing.add(id);
    }
  }
  for (const premise of executable.premises) {
    if (premise.kind === 'assumeAttributes') {
      check([premise.instanceId]);
      continue;
    }
    for (const card of premise.cards) {
      check(getLocationReferences(card.location));
      check(getIdentityReferences(card.identity));
    }
  }
  if (executable.lifecycle.kind === 'activate') {
    const { source, grantSource } = executable.lifecycle.link;
    check(getLocatedReferences(source));
    if (grantSource) check(getLocatedReferences(grantSource));
  }
  for (const clause of executable.clauses) {
    for (const choice of clause.choices) {
      if (choice.kind === 'cards' || choice.kind === 'targets') check(choice.cards);
    }
    for (const operation of clause.operations) {
      check(getOperationReferences(operation));
      if (operation.kind === 'draw' || operation.kind === 'banishTop') {
        for (const result of operation.results) {
          if (result.kind === 'unknown') available.add(result.resultId);
        }
      }
    }
  }
  for (const usage of executable.usageTransitions) check(getUsageReferences(usage.subject));
  if (historical.landing) {
    const { cards, restrictions, usages } = historical.landing;
    for (const card of cards) {
      check(getLocatedReferences(card));
      check(getIdentityReferences(card.identity));
    }
    check(restrictions.flatMap(rule => getLocatedReferences(rule.source)));
    check(usages.flatMap(usage => getUsageReferences(usage.subject)));
  }
  return missing;
}

/** 配列の並びに依存しないよう、先端から親をたどる。 */
export function readPath(archive: RouteArchive, tip: NodeId): HistoryNode[] {
  const entries = new Map(archive.nodes.map(node => [node.executable.id, node]));
  const ancestors = new Set<NodeId>();
  const path = [];
  let id: NodeId | null = tip;
  while (id !== null) {
    const node = entries.get(id);
    if (!node || ancestors.has(id)) throw new Error(`Invalid fixture path at ${id}`);
    ancestors.add(id);
    path.push(node);
    id = node.executable.parentId;
  }
  return path.reverse();
}

/** 分岐を越えて前提を持ち込まないよう、先端ごとに参照元を調べる。 */
export function findMissingReferences(archive: RouteArchive) {
  const missing: { nodeId: NodeId; instanceId: InstanceId }[] = [];
  for (const branch of archive.branches) {
    const opening = archive.openings.find(candidate => candidate.id === branch.openingId);
    if (!opening) throw new Error(`Missing fixture opening for ${branch.id}`);
    const { main, extra, side } = opening.remaining;
    const available = new Set([
      ...opening.hand.map(entry => entry.card.instanceId),
      ...[...main, ...extra, ...side].map(card => card.instanceId),
    ]);
    for (const node of readPath(archive, branch.tip)) {
      for (const premise of node.executable.premises) {
        if (premise.kind !== 'introduce') continue;
        for (const card of premise.cards) available.add(card.instanceId);
      }
      for (const instanceId of findMissingNodeReferences(node, available)) {
        missing.push({ nodeId: node.executable.id, instanceId });
      }
    }
  }
  return missing;
}
