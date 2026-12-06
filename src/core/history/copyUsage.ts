import type { UsagePolicy } from '../catalog/definitions';
import type { InstanceId, NodeId, Player } from '../identifiers';
import { checkRetiredDeckResults, failUnknownFact } from '../operations/operationMessages';
import type { LocatedCard } from '../state/cards';
import { findPossibleRetiredCopies, listCopyAlternatives } from '../state/copyAlternatives';
import type { GameState } from '../state/gameState';
import { isEvaluatorAtLeast, type ExecutableNode } from './history';
import { failNode } from './historyMessages';

/** 今の使用回数に含まれる個体ごとの記録を返す。 */
export function getInstanceUsages(state: GameState, actor: Player, policy: UsagePolicy) {
  return state.usages.flatMap(({ subject, turn, consumed, reservations }) =>
    subject.scope === 'instance' && subject.player === actor && subject.policyKey === policy.key
      && (policy.period === 'duel' || turn === state.turn) && consumed + reservations.length > 0
      ? [{ id: subject.instanceId, count: consumed + reservations.length }] : []);
}

/** 一つの配置で同じ札を指す記録だけを合算する。 */
function hasUsedCopyLimit(usages: ReturnType<typeof getInstanceUsages>,
  aliases: ReadonlySet<InstanceId>, policy: UsagePolicy) {
  return usages.reduce((total, row) => total + (aliases.has(row.id) ? row.count : 0), 0)
    >= policy.limit;
}

/** 現在の参照で分かる回数と、未確定の過去の結果を含む場合の回数を照合する。 */
export function checkCopyUsageForAliases(state: GameState, source: LocatedCard, nodeId: NodeId,
  usages: ReturnType<typeof getInstanceUsages>, aliases: ReadonlySet<InstanceId>,
  policy: UsagePolicy) {
  const path = ['usageTransitions'];
  if (hasUsedCopyLimit(usages, aliases, policy)) {
    return failNode('usage-limit-reached', nodeId, path, policy.key);
  }
  const retired = findPossibleRetiredCopies(state, source, usages.map(row => row.id));
  if (retired.length && hasUsedCopyLimit(usages, new Set([...aliases, ...retired]), policy)) {
    return checkRetiredDeckResults(state, retired, path);
  }
}

/** 選んだ札の使用回数に、個体による違いがないか確かめる。 */
export function checkCopyUsage(state: GameState, node: ExecutableNode,
  source: LocatedCard | undefined, policy: UsagePolicy) {
  if (!source || policy.scope !== 'instance' || node.lifecycle.kind === 'resolve'
    || !isEvaluatorAtLeast(node.versions.evaluator, '7')) return;
  const usages = getInstanceUsages(state, node.actor, policy);
  if (!usages.length) return;
  const alternatives = listCopyAlternatives(state, node.actor, source,
    new Set(usages.map(({ id }) => id)));
  const issues = alternatives.map(({ aliases }) =>
    checkCopyUsageForAliases(state, source, node.id, usages, aliases, policy));
  if (issues.every(issue => issue?.status === '条件を満たさない')) {
    return failNode('usage-limit-reached', node.id, ['usageTransitions'], policy.key);
  }
  if (issues.some(issue => issue)) {
    const ids = issues.flatMap(issue => issue?.diagnostic.unnamedCardIds ?? []);
    return checkRetiredDeckResults(state, ids, ['usageTransitions'])
      ?? failUnknownFact(source.instanceId, 'copyUsage', ['usageTransitions']);
  }
}
