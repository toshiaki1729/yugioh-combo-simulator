import type { UsagePolicy } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import { failUnknownFact } from '../operations/operationMessages';
import type { LocatedCard } from '../state/cards';
import { listCopyAlternatives } from '../state/copyAlternatives';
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
export function hasUsedCopyLimit(usages: ReturnType<typeof getInstanceUsages>,
  aliases: ReadonlySet<InstanceId>, policy: UsagePolicy) {
  return usages.reduce((total, row) => total + (aliases.has(row.id) ? row.count : 0), 0)
    >= policy.limit;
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
  const spent = alternatives.map(({ aliases }) => hasUsedCopyLimit(usages, aliases, policy));
  if (spent.every(Boolean)) {
    return failNode('usage-limit-reached', node.id, ['usageTransitions'], policy.key);
  }
  if (spent.some(Boolean)) {
    return failUnknownFact(source.instanceId, 'copyUsage', ['usageTransitions']);
  }
}
