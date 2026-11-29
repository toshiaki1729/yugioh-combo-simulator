import { checkReservedInstance, getLayouts, type CardInstance, type GameState, type IdentityLayout,
  type InstanceId, type LocatedCard, type Location, type RecordedOperation } from '../core';
import type { DraftCandidate, DraftFrame } from './draftTypes';

// 枠の属性が同じでも、発動や回数制限が名指しした個体は置き換えられない。
function collectReferencedInstances(state: GameState) {
  const ids = new Set(state.reserved);
  function addLocated(card?: LocatedCard) {
    if (!card) return;
    ids.add(card.instanceId);
    if (card.location.zone === 'material') ids.add(card.location.host.instanceId);
  }
  for (const row of state.chain?.links ?? []) {
    addLocated(row.link.source);
    addLocated(row.link.grantSource);
    addLocated(row.permissionSource);
    if (row.cleanupSource) ids.add(row.cleanupSource.instanceId);
    const permission = row.link.handActivationPermission;
    if (permission) ids.add(permission.source.instanceId);
    for (const selected of row.activationChoices ?? []) {
      selected.targetLocations?.forEach(addLocated);
      const cards = selected.choices.flatMap(choice => 'cards' in choice ? choice.cards : []);
      cards.forEach(id => ids.add(id));
    }
  }
  for (const trigger of state.pendingTriggers) addLocated(trigger.source);
  for (const restriction of state.restrictions) addLocated(restriction.source);
  for (const row of state.negatedEffects) ids.add(row.occurrence.instanceId);
  for (const row of state.resultOwners ?? []) ids.add(row.resultId);
  for (const { location } of state.cards) {
    if (location.zone === 'material') ids.add(location.host.instanceId);
  }
  const transitions = state.history?.flatMap(node => node.usageTransitions) ?? [];
  for (const { subject } of [...state.usages, ...transitions]) {
    if (subject.scope === 'instance') ids.add(subject.instanceId);
    if (subject.scope === 'occurrence') ids.add(subject.occurrence.instanceId);
  }
  for (const player of Object.values(state.players)) {
    const orders = [player.recordedDeckOrder, ...Object.values(player.deckKnowledgeByViewer)];
    for (const order of orders) {
      order?.knownTop.forEach(id => ids.add(id));
      order?.knownBottom.forEach(id => ids.add(id));
    }
  }
  return ids;
}

// 不明のドローの候補や順不同の部分は、個体を指定した記録とは区別する。
function collectOperationReferences(operations: readonly RecordedOperation[],
  ids: Set<InstanceId>) {
  const pools: Set<InstanceId>[] = [];
  function addLocation(location: Location) {
    if (location.zone === 'material') ids.add(location.host.instanceId);
  }
  function addCard(card: LocatedCard) {
    ids.add(card.instanceId);
    addLocation(card.location);
  }
  for (const operation of operations) {
    if ('card' in operation) addCard(operation.card);
    if ('to' in operation) addLocation(operation.to);
    if ('host' in operation) ids.add(operation.host.instanceId);
    if (operation.kind === 'detach') ids.add(operation.material);
    if (operation.kind === 'negateInstance') ids.add(operation.occurrence.instanceId);
    if (operation.kind === 'applyRestriction') addCard(operation.restriction.source);
    if (operation.kind === 'reveal' && operation.observedInstanceId) {
      ids.add(operation.observedInstanceId);
    }
    if (operation.kind === 'summon') {
      for (const material of operation.materials) {
        addCard(material.card);
        addLocation(material.to);
      }
    }
    if ('results' in operation) {
      operation.results.forEach(result => {
        if (result.kind === 'unknown') pools.push(new Set(result.candidates));
        ids.add(result.kind === 'unknown' ? result.resultId : result.instanceId);
      });
    }
    if (operation.kind === 'shuffle' && operation.order) {
      operation.order.knownTop.forEach(id => ids.add(id));
      operation.order.knownBottom.forEach(id => ids.add(id));
      pools.push(new Set(operation.order.unordered));
    }
    if (operation.kind === 'usage') {
      const { subject } = operation;
      if (subject.scope === 'instance') ids.add(subject.instanceId);
      if (subject.scope === 'occurrence') ids.add(subject.occurrence.instanceId);
    }
  }
  return pools;
}

function getOriginSlots(layouts: readonly IdentityLayout[], id: InstanceId, ownSlot?: number) {
  return layouts.map(layout => layout.domains.flatMap((domain, slot) => {
    if (!domain.includes(id)) return [];
    // 抽選前の確定枠同士は、それぞれが自分の枠だけを指していれば交換できる。
    return [slot === ownSlot && domain.length === 1 ? 'own' : slot];
  }));
}

function getSlotFacts(state: GameState, index: number, layouts: readonly IdentityLayout[],
  hasOriginalId: boolean) {
  const { instanceId, identity, location, possibleInstances, ...facts } = state.cards[index];
  if (location.zone !== 'deck' || identity.kind === 'known'
    || layouts.some(layout => layout.bindings[index].length
      || !layout.orders[location.player].unordered.includes(index))) return;
  const domains = [...layouts.map(layout => layout.domains[index]),
    ...Object.values(possibleInstances ?? {})];
  return [location, facts, identity, domains.map(ids =>
    hasOriginalId && ids.length === 1 && ids[0] === instanceId ? null : ids)];
}

/** 記録に使う全個体を回答として残し、交換しても区別できないデッキの候補をまとめる。 */
export function groupDeckCandidates(frame: DraftFrame, candidates: readonly DraftCandidate[],
  usesOriginalIds = false) {
  const { state, selectedInstances, operations } = frame;
  if (state.limitedViews?.length || (!usesOriginalIds
    && !candidates.some(row => row.card?.location.zone === 'deck'))) return;
  const views = ['actual', 'self', 'opponent'] as const;
  const partitions = views.map(view => getLayouts(state, view));
  if (partitions.some(group => !group.length)) return;
  const layouts = partitions.flat();
  const references = collectReferencedInstances(state);
  const pools = collectOperationReferences(operations, references);
  for (const layout of layouts) {
    for (const binding of layout.bindings) binding.forEach(id => references.add(id));
  }
  const slots = new Map<string, number>(state.cards.map((card, index) => [card.instanceId, index]));
  const originals = new Map<string, CardInstance>(
    state.identitySources?.map(card => [card.instanceId, card]));
  function getMember(candidate: DraftCandidate) {
    const index = slots.get(candidate.id);
    const original = originals.get(candidate.id);
    const slot = index === undefined ? undefined : state.cards[index];
    const id = original?.instanceId ?? slot?.instanceId;
    if (!id || references.has(id) || selectedInstances.has(id) || candidate.effect
      || checkReservedInstance(state, id, [], 'reserved-hand-choice')) return;
    if (!usesOriginalIds && (candidate.card?.location.zone !== 'deck'
      || candidate.card.instanceId !== id)) return;
    if (index !== undefined) {
      const hasOriginalId = !!original || !state.identitySources;
      if (original && !partitions[0].every(layout => layout.domains[index].length === 1
        && layout.domains[index][0] === id)) return;
      const slotFacts = getSlotFacts(state, index, layouts, hasOriginalId);
      if (!slotFacts) return;
      const originSlots = hasOriginalId && getOriginSlots(layouts, id, index);
      return { id, facts: [slotFacts, originSlots, original?.identity] };
    }
    // 抽選元の個体は現在の枠と別物。各割り当てで同じ枠に入り得る場合だけまとめる。
    if (usesOriginalIds && original?.identity.kind === 'anonymous') {
      return { id, facts: [original.owner, original.identity, getOriginSlots(layouts, id)] };
    }
  }
  const groups = new Map<string, InstanceId[]>();
  const rows: { candidate: DraftCandidate; members?: InstanceId[] }[] = [];
  for (const candidate of candidates) {
    const member = getMember(candidate);
    if (!member) {
      rows.push({ candidate });
      continue;
    }
    const { diagnostic, label, match } = candidate;
    const membership = pools.map(pool => pool.has(member.id));
    const key = JSON.stringify([member.facts, membership, label, match, diagnostic?.code,
      diagnostic?.reason, diagnostic?.status]);
    const members = groups.get(key);
    if (members) members.push(member.id);
    else {
      const first = [member.id];
      rows.push({ candidate, members: first });
      groups.set(key, first);
    }
  }
  if (rows.length === candidates.length) return;
  return rows.map(({ candidate, members }) => members && members.length > 1
    ? { ...candidate, count: members.length, memberIds: members } : candidate);
}
