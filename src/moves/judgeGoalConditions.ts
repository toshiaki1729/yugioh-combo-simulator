import { DEFAULT_COPY_LIMIT, matchInstances, type InstanceId } from '../core';
import { canNameGoalSource, matchesGoalZone, type GoalKnowledge } from './goalKnowledge';
import type { GoalAlternative, GoalCondition } from './routeGoals';

type Domain = GoalKnowledge['layouts'][number];
type SlotChoice = { card: number | null; consumes: boolean; sources: InstanceId[] };

function listSlotChoices(facts: GoalKnowledge, domains: Domain,
  names: ReadonlyMap<number, GoalAlternative>,
  sources: ReadonlyMap<InstanceId, GoalKnowledge['sources'][number]>, index: number) {
  const slot = facts.slots[index];
  const choices = new Map<string, SlotChoice>();
  function add(card: number | null, consumes: boolean, id: InstanceId) {
    const key = JSON.stringify([card, consumes]);
    const existing = choices.get(key);
    if (existing) existing.sources.push(id);
    else choices.set(key, { card, consumes, sources: [id] });
  }
  for (const id of domains[index]) {
    const source = sources.get(id)!;
    if (slot.byOwner && source.owner !== 'self') {
      add(null, false, id);
      continue;
    }
    const visible = source.owner === facts.viewer || slot.visible;
    if (visible && source.konamiId !== undefined) {
      add(names.has(source.konamiId) ? source.konamiId : null, false, id);
      continue;
    }
    add(null, false, id);
    for (const [cid, goal] of names) {
      if (!visible || canNameGoalSource(source, goal)) {
        add(cid, source.owner === 'self' && source.konamiId === undefined, id);
      }
    }
  }
  return [...choices.values()];
}

/** 同じ未確定のカードを複数の条件が参照するとき、全条件を同一の割り当てで調べる。 */
export function judgeGoalConditions(facts: GoalKnowledge, conditions: readonly GoalCondition[]) {
  const goals = conditions.flatMap(row => row.alternatives);
  const names = new Map(goals.map(goal => [goal.konamiId, goal]));
  const sources = new Map(facts.sources.map(source => [source.id, source]));
  let reached = false, missed = false;
  for (const domains of facts.layouts) {
    const slots = facts.slots.flatMap((slot, index) =>
      goals.some(goal => matchesGoalZone(slot.zone, goal.zone))
        ? [{ index, choices: listSlotChoices(facts, domains, names, sources, index) }] : []);
    // 名前が確定している枠から数え、残りの枠を見なくても決まる組合せを先に除く。
    slots.sort((left, right) => left.choices.length - right.choices.length);
    const counts = new Map(goals.map(goal => [goal, 0]));
    const spent = new Map<number, number>();
    function inspect(position: number, rows: Domain) {
      if (reached && missed) return;
      if (conditions.every(row => row.alternatives.some(goal => counts.get(goal)! >= goal.count))) {
        reached = true;
        return;
      }
      if (position === slots.length) {
        missed = true;
        return;
      }
      const { index, choices } = slots[position];
      for (const choice of choices) {
        const cid = choice.card;
        const group = cid === null ? null : facts.copyGroupIds?.[cid] ?? cid;
        const used = group === null ? 0 : spent.get(group) ?? 0;
        if (group !== null && choice.consumes
          && used >= (facts.anonymousLimits[group] ?? DEFAULT_COPY_LIMIT)) continue;
        const next = [...rows];
        next[index] = choice.sources;
        if (choices.length > 1 && !matchInstances(next)) continue;
        const matches = goals.filter(goal => goal.konamiId === cid
          && matchesGoalZone(facts.slots[index].zone, goal.zone));
        for (const goal of matches) counts.set(goal, counts.get(goal)! + 1);
        if (group !== null && choice.consumes) spent.set(group, used + 1);
        inspect(position + 1, next);
        if (group !== null && choice.consumes) spent.set(group, used);
        for (const goal of matches) counts.set(goal, counts.get(goal)! - 1);
        if (reached && missed) return;
      }
    }
    inspect(0, domains);
    if (reached && missed) return 'undecidable';
  }
  if (reached) return 'reached';
  return missed ? 'unreached' : 'undecidable';
}
