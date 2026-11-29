import { bindChoiceInstances } from '../state/deckCopyExchange';
import { confirmOperationOperands, resolveChoiceDeckOrigin } from './deckSelectionOrigins';
import type { Catalog, EffectClause } from '../catalog/definitions';
import { matchCardAttributes } from '../state/cardProperties';
import type { CardAttributes, CardIdentity } from '../state/cards';
import { getCandidates } from '../state/instanceAssignments';
import type { InstanceId, Player } from '../identifiers';
import { describeAttributePremise } from '../route/routeMessages';
import type { BranchPremise } from '../route/route';
import type { GameState } from '../state/gameState';
import type { ExecutableNode } from './history';
import { failNode } from './historyMessages';
import { usesResponseRules } from './history';
import { assumeDeckIdentity } from '../state/assumeDeckIdentity';
import { locateDeckIdentitySelection } from '../route/deckIdentitySelection';
import { confirmRecordedDeckChoices } from '../state/confirmDeckSelection';
import { locateFailure } from './bindClauses';
import { getChoiceDeckPlayer } from './chain';

/** 表示中の枠名のほか、抽選前の個体と以前の結果 ID も同じ経路に属する。 */
export function hasRecordedInstance(state: GameState, id: InstanceId) {
  return state.cards.some(card => card.instanceId === id)
    || state.identitySources?.some(card => card.instanceId === id)
    || state.layouts?.actual[0]?.bindings.some(row => row.includes(id));
}

/** 照会専用の個体は履歴中の個体と区別し、元の盤面には書き込まない。 */
export function getHypotheticalHandCard(state: GameState, owner: Player, identity: CardIdentity) {
  let suffix = 0;
  let instanceId: InstanceId = 'instance:response-query';
  while (hasRecordedInstance(state, instanceId)) instanceId = `instance:response-query-${++suffix}`;
  return { instanceId, owner, identity, location: { zone: 'hand', player: owner } } as const;
}

/** 手札の個体を各視点の割り当てにも加える。 */
export function introduceHandCard(state: GameState,
  card: Extract<BranchPremise, { kind: 'introduce' }>['cards'][number]) {
  const { instanceId, owner, identity } = card;
  const possibleInstances = { actual: [instanceId], self: [instanceId], opponent: [instanceId] };
  state.cards = [...state.cards, { ...card, knownTo: [owner], possibleInstances }];
  if (state.identitySources) {
    state.identitySources = [...state.identitySources, { instanceId, owner, identity }];
  }
  if (state.layouts) {
    const layouts = { ...state.layouts };
    for (const view of ['actual', 'self', 'opponent'] as const) {
      layouts[view] = layouts[view].map(layout => ({ ...layout,
        domains: [...layout.domains, [instanceId]], bindings: [...layout.bindings, []] }));
    }
    state.layouts = layouts;
  }
}

type AttributePremise = Extract<BranchPremise, { kind: 'assumeAttributes' }>;

function assumeAttributes(state: GameState, premise: AttributePremise,
  catalog: Catalog, node: ExecutableNode, index: number) {
  const { instanceId, evidenceIds, attributes } = premise;
  const card = state.cards.find(entry => entry.instanceId === instanceId);
  const path = ['premises', index];
  if (!card) return failNode('history-card-missing', node.id, path, instanceId);
  if (card.identity.kind !== 'anonymous' || !Object.keys(attributes).length
    || attributes.kinds?.length === 0 || !evidenceIds.length
    || evidenceIds.some(id => !catalog.evidence.some(source => source.id === id))
    || matchCardAttributes(card.identity, attributes, catalog) === false) {
    return failNode('assumption-invalid', node.id, path, instanceId);
  }
  const known = card.identity.attributes;
  const refined: CardAttributes = { ...known, ...attributes };
  if (known.kinds?.length && attributes.kinds) {
    refined.kinds = known.kinds.filter(kind => attributes.kinds!.includes(kind));
  }
  for (const key of ['monsterTypes', 'archetypes', 'linkArrows'] as const) {
    if (known[key] && attributes[key]) {
      refined[key] = [...new Set([...known[key], ...attributes[key]])];
    }
  }
  if (known.hasCompleteMonsterTypes) refined.hasCompleteMonsterTypes = true;
  const needsMonster = refined.monsterTypes?.length || refined.race !== undefined
    || refined.attribute !== undefined || refined.level !== undefined || refined.rank !== undefined
    || refined.linkArrows?.length;
  if (needsMonster && refined.kinds && !refined.kinds.includes('monster')) {
    return failNode('assumption-invalid', node.id, path, instanceId);
  }
  if (needsMonster) refined.kinds = ['monster'];
  const identity = { kind: 'anonymous', attributes: refined } as const;
  const [original] = getCandidates(card, 'actual');
  state.cards = state.cards.map(entry => entry === card ? { ...entry, identity } : entry);
  if (state.identitySources) {
    state.identitySources = state.identitySources.map(entry => entry.instanceId === original
      ? { ...entry, identity } : entry);
  }
}

/** 手順に記録した前提を順番に、その経路の盤面だけに反映する。 */
export function applyPremises(state: GameState, node: ExecutableNode, catalog: Catalog) {
  for (const [index, premise] of node.premises.entries()) {
    const path = ['premises', index];
    if (premise.kind === 'assumeDeckIdentity') {
      if (!usesResponseRules(node.versions.evaluator)) {
        return failNode('premise-unsupported', node.id, path);
      }
      const use = locateDeckIdentitySelection(node, premise);
      if (premise.selection && !use) {
        return failNode('deck-identity-invalid', node.id, path, premise.instanceId);
      }
      if (premise.selection?.choiceKey !== undefined || use?.offset !== undefined) continue;
      const next = assumeDeckIdentity(state, premise, catalog);
      if (!next) return failNode('deck-identity-invalid', node.id, path, premise.instanceId);
      Object.assign(state, next);
      continue;
    }
    if (premise.kind === 'assumeAttributes') {
      const failure = assumeAttributes(state, premise, catalog, node, index);
      if (failure) return failure;
      state.assumptions = [...state.assumptions, ...describeAttributePremise(premise)];
      continue;
    }
    for (const [position, card] of premise.cards.entries()) {
      const { instanceId, owner, location, identity } = card;
      if (owner === 'opponent' && location.zone !== 'hand') {
        return failNode('premise-unsupported', node.id, [...path, 'cards', position]);
      }
      if (hasRecordedInstance(state, instanceId) || owner !== 'opponent' || location.zone !== 'hand'
        || location.player !== owner || identity.kind === 'unresolved') {
        return failNode('premise-card-invalid', node.id, [...path, 'cards', position], instanceId);
      }
      introduceHandCard(state, card);
    }
    state.assumptions = [...state.assumptions, ...premise.assumptions];
  }
}

/** 入力時と同じく、登録済みの個体を先に確かめ、不足分にはその選択の仮定を適用する。 */
export function applyRecordedDeckChoice(state: GameState, node: ExecutableNode, index: number,
  position: number, catalog: Catalog, alreadyApplied: readonly BranchPremise[] = [],
  definition?: EffectClause, allowInference = !node.revisionOf, recordOrigin = false) {
  const clause = node.clauses[index];
  const recorded = clause.choices[position];
  const path = ['clauses', index, 'choices', position];
  if (recordOrigin && !definition && 'cards' in recorded) {
    const missing = recorded.cards.find(id => !hasRecordedInstance(state, id));
    if (missing) return failNode('history-card-missing', node.id, path, missing, clause.clauseKey);
  }
  const origin = resolveChoiceDeckOrigin(state, recorded, clause, node.actor,
    definition, allowInference, recordOrigin);
  if (!origin.ok) return locateFailure(origin, node, clause, path);
  const { choice } = origin;
  const premises = node.premises.flatMap(premise => {
    if (premise.kind !== 'assumeDeckIdentity' || premise.selection?.choiceKey !== choice.choiceKey
      || premise.selection.clauseKey !== clause.clauseKey) return [];
    const use = locateDeckIdentitySelection(node, premise);
    return use?.index === index && use.position === position ? [premise] : [];
  });
  let registered = choice;
  if ('cards' in choice && choice.fromDeck && premises.length) {
    const assumed = new Set(premises.map(premise => premise.instanceId));
    registered = { ...choice, fromDeck: choice.cards.map((id, i) => assumed.has(id)
      ? null : getChoiceDeckPlayer(choice.fromDeck, i) ?? null) };
  }
  const confirmed = confirmRecordedDeckChoices(state, [registered], catalog, node.actor);
  if (!confirmed.ok) {
    return locateFailure(confirmed, node, clause, path);
  }
  state = confirmed.value;
  for (const premise of premises) {
    if (alreadyApplied.includes(premise)) continue;
    const next = assumeDeckIdentity(state, premise, catalog);
    if (!next) {
      const path = ['premises', node.premises.indexOf(premise)];
      return failNode('deck-identity-invalid', node.id, path, premise.instanceId);
    }
    state = next;
  }
  if (premises.length) {
    const selected = confirmRecordedDeckChoices(state, [choice], catalog, node.actor);
    if (!selected.ok) return locateFailure(selected, node, clause, path);
    state = selected.value;
  }
  if ('cards' in choice) state = bindChoiceInstances(state, choice.cards);
  return { ok: true, value: state, premises, resolvedChoice: choice,
    choice: origin.needsOrigin ? choice : clause.choices[position] } as const;
}

/** 元個体を指定する操作に結び付いた仮定は、それより前の抽選や選択に使わない。 */
export function prepareRecordedOperands(state: GameState, node: ExecutableNode, index: number,
  offset: number, catalog: Catalog) {
  const premises = [];
  for (const [i, premise] of node.premises.entries()) {
    if (premise.kind !== 'assumeDeckIdentity'
      || premise.selection?.choiceKey !== undefined) continue;
    const use = locateDeckIdentitySelection(node, premise);
    if (use?.index !== index || use.offset !== offset) continue;
    const next = assumeDeckIdentity(state, premise, catalog);
    if (!next) {
      return failNode('deck-identity-invalid', node.id, ['premises', i], premise.instanceId);
    }
    state = next;
    premises.push(premise);
  }
  const result = confirmOperationOperands(state, node.clauses[index].operations[offset],
    catalog, node.actor);
  return result.ok ? { ...result, premises } : result;
}
