import { collectReferencedInstances, checkReservedInstance, getCandidates, readKnownOrder,
  type CardInstance,
  type GameState,
  type InstanceId, type LocatedCard, type Location, type RecordedOperation } from '../core';
import type { DraftCandidate, DraftFrame } from './draftTypes';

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

function getSlotFacts(card: GameState['cards'][number], state: GameState,
  originals: ReadonlyMap<string, CardInstance>, references: ReadonlySet<InstanceId>) {
  const { instanceId, identity, location, possibleInstances, ...facts } = card;
  if (location.zone !== 'deck' || identity.kind === 'known' || card.recordedAliases?.length
    || !readKnownOrder(state, location.player, 'actual').unordered.includes(instanceId)) return;
  const ids = possibleInstances?.actual ?? getCandidates(card, 'actual');
  const candidates = ids.map(id => {
    const original = originals.get(id);
    return original?.identity.kind === 'anonymous' && !references.has(id)
      ? JSON.stringify([original.owner, original.identity]) : id;
  });
  const attributes = identity.kind === 'anonymous' ? identity.attributes : undefined;
  return [location, facts, attributes, [...new Set(candidates)].sort()];
}

/** 記録に使う全個体を回答として残し、交換しても区別できないデッキの候補をまとめる。 */
export function groupDeckCandidates(frame: DraftFrame, candidates: readonly DraftCandidate[],
  usesOriginalIds = false) {
  const { state, selectedInstances, operations } = frame;
  if (state.limitedViews?.length || (!usesOriginalIds
    && !candidates.some(row => row.card?.location.zone === 'deck'))) return;
  const references = collectReferencedInstances(state);
  const pools = collectOperationReferences(operations, references);
  const slotsByOriginal = new Map<InstanceId, number[]>();
  for (const [index, card] of state.cards.entries()) {
    card.recordedAliases?.forEach(id => references.add(id));
    for (const id of getCandidates(card, 'actual')) {
      const positions = slotsByOriginal.get(id) ?? [];
      positions.push(index);
      slotsByOriginal.set(id, positions);
    }
  }
  const slots = new Map<string, number>(state.cards.map((card, index) => [card.instanceId, index]));
  const originals = new Map<string, CardInstance>((state.identitySources ?? state.cards.flatMap(
    ({ instanceId, identity, owner }) => owner ? [{ instanceId, identity, owner }] : []))
    .map(card => [card.instanceId, card]));
  function getMember(candidate: DraftCandidate) {
    const index = slots.get(candidate.id);
    const original = originals.get(candidate.id);
    const slot = index === undefined ? undefined : state.cards[index];
    const id = original?.instanceId ?? slot?.instanceId;
    if (!id || references.has(id) || selectedInstances.has(id) || candidate.effect
      || checkReservedInstance(state, id, [], 'reserved-hand-choice')) return;
    if (!usesOriginalIds && (candidate.card?.location.zone !== 'deck'
      || candidate.card.instanceId !== id)) return;
    if (slot && index !== undefined) {
      const occupied = slotsByOriginal.get(id);
      if (original && (occupied?.length !== 1 || occupied[0] !== index)) return;
      const slotFacts = getSlotFacts(slot, state, originals, references);
      if (!slotFacts) return;
      return { id, facts: [slotFacts, original?.identity] };
    }
    // 抽選元の個体は現在の枠と別物。各割り当てで同じ枠に入り得る場合だけまとめる。
    if (usesOriginalIds && original?.identity.kind === 'anonymous') {
      return { id, facts: [original.owner, original.identity, slotsByOriginal.get(id)] };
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
