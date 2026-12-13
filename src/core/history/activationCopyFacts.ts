import type { Catalog } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import { checkRetiredDeckResults, failUnknownFact } from '../operations/operationMessages';
import { checkRestrictionsForCopy, getActiveRestrictions } from '../operations/restrictions';
import { listCopyAlternatives } from '../state/copyAlternatives';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import { failNode } from './historyMessages';
import { checkCopyUsageForAliases, getInstanceUsages } from './copyUsage';

/** 同じ元個体の回数と制約を照合して、別々の個体の許可を組み合わせない。 */
export function checkActivationCopyFacts(state: GameState, link: ChainLink, catalog: Catalog) {
  const card = state.cards.find(row => row.instanceId === link.source.instanceId);
  if (!card || !state.identitySources) return;
  const policies = findEffectDefinition(catalog, link.effect)?.usage.filter(policy =>
    policy.scope === 'instance' && policy.reserveAt === 'activation') ?? [];
  const uses = policies.map(policy => ({ policy,
    usage: getInstanceUsages(state, link.actor, policy) }))
    .filter(row => row.usage.length);
  if (!uses.length) return;
  const rules = getActiveRestrictions(state).filter(rule =>
    rule.player === link.actor && rule.definition.action === 'activate'
      && rule.definition.appliesTo !== 'target');
  const refs = new Set([...rules.map(rule => rule.source.instanceId),
    ...uses.flatMap(row => row.usage.map(usage => usage.id))]);
  const alternatives = listCopyAlternatives(state, link.actor, card, refs);
  if (alternatives.length < 2 && ![...refs].some(id => state.retiredDeckResults?.includes(id))) {
    return;
  }
  const results = alternatives.map(({ aliases, identity }) => {
    const candidate = identity ? { ...card, identity } : card;
    const restricted = checkRestrictionsForCopy(state, catalog, candidate, rules,
      undefined, undefined, aliases);
    const used = uses.map(({ usage, policy }) =>
      checkCopyUsageForAliases(state, card, link.committedAt, usage, aliases, policy));
    return used.find(issue => issue?.status === '条件を満たさない')
      ?? (restricted?.status === '条件を満たさない' ? restricted : undefined)
      ?? used.find(issue => issue) ?? restricted;
  });
  if (results.every(issue => issue?.status === '条件を満たさない')) {
    const first = results[0]!;
    if (results.every(issue => issue?.diagnostic.code === first.diagnostic.code
      && issue.diagnostic.detail === first.diagnostic.detail)) return first;
    return failNode('response-originals-refused', link.committedAt, ['lifecycle', 'link', 'source'],
      card.instanceId);
  }
  if (results.some(issue => issue)) {
    const unnamed = results.flatMap(issue => issue?.diagnostic.unnamedCardIds ?? []);
    const retired = checkRetiredDeckResults(state, unnamed, ['lifecycle', 'link', 'source']);
    if (retired) return retired;
    const usage = results.some(issue => issue?.diagnostic.code === 'usage-limit-reached');
    return usage ? failUnknownFact(card.instanceId, 'copyUsage', ['usageTransitions'])
      : failUnknownFact(card.instanceId, 'copyRestriction', ['lifecycle', 'link', 'source']);
  }
}
