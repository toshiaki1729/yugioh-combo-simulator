import type { Landing } from '../core';
import { getGoalZone, judgeHiddenCount, matchesGoalZone, type GoalKnowledge }
  from './goalKnowledge';
import { goalMessages as words } from './goalMessages';
import { judgeGoalConditions } from './judgeGoalConditions';
import type { GoalAlternative, GoalRevision } from './routeGoals';

/** 一つの候補、条件、段階が着地点で満たされたか。 */
export type GoalStatus = 'reached' | 'unreached' | 'undecidable';

/** 着地点を記録した時点の候補があれば、領域をまたいで元の個体を照合する。 */
export type GoalLanding = Landing & { knowledge?: GoalKnowledge };

function judgeAlternative(goal: GoalAlternative, landing: GoalLanding) {
  const cards = landing.cards.filter(card =>
    matchesGoalZone(getGoalZone(card.location), goal.zone));
  const known = cards.filter(card => card.identity.kind === 'known'
    && card.identity.konamiId === goal.konamiId
    && !(card.location.zone === 'banished' && card.location.player === null));
  if (known.length >= goal.count) return 'reached';
  const unknown = cards.filter(card => card.identity.kind !== 'known'
    || (card.identity.konamiId === goal.konamiId && card.location.zone === 'banished'
      && card.location.player === null));
  if (known.length + unknown.length < goal.count) return 'unreached';
  return landing.knowledge ? judgeHiddenCount(landing.knowledge, goal) : 'undecidable';
}

/** 判定に使った目標本文を結果に残し、目標編集後も当時の意味を保つ。 */
export function evaluateGoals(goals: GoalRevision, landing: GoalLanding) {
  const tiers = goals.tiers.map(tier => {
    const conditions = tier.conditions.map(condition => {
      const alternatives = condition.alternatives.map(goal => {
        const status = judgeAlternative(goal, landing);
        const reason = status === 'undecidable' ? words.unknownCards(words.zones[goal.zone])
          : undefined;
        return { ...goal, status, ...(reason && { code: 'goal-card-unknown' as const, reason }) };
      });
      let status: GoalStatus = 'unreached';
      if (alternatives.some(row => row.status === 'reached')) status = 'reached';
      else if (alternatives.some(row => row.status === 'undecidable')) status = 'undecidable';
      const unknown = alternatives.filter(row => row.status === 'undecidable');
      if (landing.knowledge && status === 'undecidable' && unknown.length > 1) {
        status = judgeGoalConditions(landing.knowledge, [{ alternatives: unknown }]);
      }
      const issue = alternatives.length ? undefined : 'empty-condition' as const;
      return { status, alternatives, ...(issue && { issue, reason: words[issue] }) };
    });
    const unmet = conditions.filter(row => row.status !== 'reached');
    const issue = conditions.length ? undefined : 'empty-tier' as const;
    let status: GoalStatus = 'reached';
    if (issue || unmet.some(row => row.status === 'unreached')) status = 'unreached';
    else if (unmet.length) status = landing.knowledge && unmet.length > 1
      ? judgeGoalConditions(landing.knowledge, unmet) : 'undecidable';
    return { name: tier.name, status, conditions, unmet,
      ...(issue && { issue, reason: words[issue] }) };
  });
  const highest = tiers.findIndex(tier => tier.status === 'reached');
  const higherUndecidable = tiers.filter((tier, index) => tier.status === 'undecidable'
    && (highest < 0 || index < highest));
  const proven = tiers[highest];
  let summary: string = words.unreached;
  if (proven) summary = higherUndecidable.length
    ? words.higher(proven.name, higherUndecidable.map(row => row.name).join('・'))
    : words.reached(proven.name);
  else if (higherUndecidable.length) {
    const reason = higherUndecidable[0].unmet.flatMap(row => row.alternatives)
      .find(row => row.reason)!.reason!;
    summary = words.undecidable(reason);
  }
  return { revision: goals.revision, tiers, ...(proven && { highest: proven }),
    higherUndecidable, summary };
}

/** 保存時と現在の目標の結果を別々に扱う。 */
export type GoalEvaluation = ReturnType<typeof evaluateGoals>;
