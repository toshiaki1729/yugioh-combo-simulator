import type { EffectReference, UsagePolicy } from '../catalog/definitions';
import { matchesRecord } from '../decoding/recordEquality';
import type { UsageSubject } from '../operations/operations';
import { areInstanceAliases } from '../operations/deckOrder';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { findFieldOccurrence, isField } from '../state/locations';
import { isEvaluatorAtLeast, type ExecutableNode } from './history';

/** 記録の発動元から使用回数の対象を返す。 */
export function getSubject(state: GameState, node: Pick<ExecutableNode, 'actor'>,
  policy: Pick<UsagePolicy, 'key' | 'scope' | 'groupKey'>, effect: EffectReference,
  source: LocatedCard | undefined, evaluator: string): UsageSubject | undefined {
  const { scope, key: policyKey } = policy;
  const common = { player: node.actor, policyKey };
  switch (scope) {
    case 'player': return { ...common, scope };
    case 'group': return { ...common, scope, groupKey: policy.groupKey ?? policyKey };
    case 'cardName': {
      const identity = source && isEvaluatorAtLeast(evaluator, '7') && isField(source.location)
        ? findFieldOccurrence(state, { instanceId: source.instanceId,
          occurrenceId: source.location.occurrenceId }, evaluator)?.identity
        : state.cards.find(card => card.instanceId === source?.instanceId)?.identity;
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

/** 使用回数を共有する対象か確かめる。 */
export function matchesUsageSubject(state: GameState, left: UsageSubject, right: UsageSubject,
  evaluator: string) {
  if (left.scope === 'instance' && right.scope === 'instance') {
    return left.player === right.player && left.policyKey === right.policyKey
      && (left.instanceId === right.instanceId
        || areInstanceAliases(state, left.instanceId, right.instanceId, evaluator));
  }
  if (left.scope === 'occurrence' && right.scope === 'occurrence') {
    return left.player === right.player && left.policyKey === right.policyKey
      && left.occurrence.occurrenceId === right.occurrence.occurrenceId;
  }
  return matchesRecord(left, right);
}

/** 記録された使用回数の対象を照合する。 */
export function matchesSubmittedSubject(state: GameState, expected: UsageSubject | undefined,
  recorded: UsageSubject, evaluator: string) {
  if (!expected || !matchesUsageSubject(state, expected, recorded, evaluator)) return false;
  if (expected.scope !== 'occurrence' || recorded.scope !== 'occurrence') return true;
  const source = expected.occurrence.instanceId;
  const referenced = recorded.occurrence.instanceId;
  if (isEvaluatorAtLeast(evaluator, '7')
    && findFieldOccurrence(state, expected.occurrence, evaluator)?.instanceId === referenced) {
    return true;
  }
  return source === referenced || areInstanceAliases(state, source, referenced, evaluator);
}

/** 判定の対象となる期間と使用回数を取り出す。 */
export function getRelevantUsages(state: GameState, subject: UsageSubject,
  policy: UsagePolicy | undefined, evaluator: string) {
  return state.usages.filter(row => {
    if (policy?.period !== 'duel' && row.turn !== state.turn) return false;
    if (subject.scope === 'group' && row.subject.scope === 'group') {
      return subject.player === row.subject.player && subject.groupKey === row.subject.groupKey;
    }
    return matchesUsageSubject(state, subject, row.subject, evaluator);
  });
}
