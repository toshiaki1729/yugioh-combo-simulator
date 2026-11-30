import { branchKey, type BranchId } from '../../core';
import {
  getBookReply, readBookOutcome, type GoalAlternative, type GoalEvaluation, type RouteBook,
} from '../../moves';
import { goalScreenMessages as words } from './goalScreenMessages';

/** readBookOutcome が返す、1 つの枝の版の状態・着地点・目標の結果・注記。 */
export type BookOutcome = ReturnType<typeof readBookOutcome>;

type EvaluatedCondition = GoalEvaluation['tiers'][number]['conditions'][number];

/** 目標の 1 つの候補（カード名・領域・枚数）。 */
export function describeAlternative(alternative: Pick<GoalAlternative, 'cardName' | 'zone'
  | 'count'>) {
  return words.alternative(alternative.cardName, words.zones[alternative.zone], alternative.count);
}

/** 1 つの条件。候補が 2 つ以上なら「どれか 1 つ」を先に書く。 */
export function describeCondition(alternatives: readonly Pick<GoalAlternative, 'cardName'
  | 'zone' | 'count'>[]) {
  const texts = alternatives.map(describeAlternative);
  return texts.length > 1 ? `${words.any}: ${texts.join('・')}` : texts[0] ?? '';
}

// 確かめられない条件には、評価が付けた理由（どの領域に特定できないカードがあるか）を添える。
function describeEvaluatedCondition(condition: EvaluatedCondition) {
  if (condition.reason) return condition.reason;
  const text = describeCondition(condition.alternatives);
  const reason = condition.alternatives.find(row => row.reason)?.reason;
  return condition.status === 'undecidable' && reason
    ? words.undecidableAlternative(text, reason) : text;
}

/** 届いた段階より上の、届かなかった（確かめられない）段階と、その足りない条件。 */
export function listUnmetTiers(evaluation: GoalEvaluation) {
  const highest = evaluation.highest ? evaluation.tiers.indexOf(evaluation.highest) : -1;
  const above = highest < 0 ? evaluation.tiers : evaluation.tiers.slice(0, highest);
  return above.filter(tier => tier.status !== 'reached').map(tier => ({
    name: tier.name,
    conditions: tier.reason ? [tier.reason] : tier.unmet.map(describeEvaluatedCondition),
  }));
}

/** 比較の「目標」の片側。届いた段階の文の後に、足りない条件を段階ごとに書く。 */
export function describeGoalLines(evaluation: GoalEvaluation) {
  return [evaluation.summary, ...listUnmetTiers(evaluation).flatMap(tier =>
    tier.conditions.map(condition => `${words.unmetTier(tier.name)} ${condition}`))];
}

/** 枝の今の版の状態と結果。版が見つからなければ undefined。 */
export function readHeadOutcome(book: RouteBook, id: BranchId): BookOutcome | undefined {
  const row = book.revisions[branchKey({ id, revision: book.heads[id] })];
  return row && readBookOutcome(book, row);
}

/**
 * 印を付けた枝を、分かれた時点（手順と応答の機会）ごとに集める。応答できる時点の行に、その時点の
 * 「マスカン候補」と枝の名前を出すために使う。
 */
export function listMarkedPoints(book: RouteBook, names: ReadonlyMap<BranchId, string>) {
  const marks = new Map<string, string[]>();
  for (const id of Object.keys(book.heads) as BranchId[]) {
    const row = book.revisions[branchKey({ id, revision: book.heads[id] })];
    const reply = row && getBookReply(book, row);
    if (!reply?.marked) continue;
    const key = `${reply.nodeId}:${reply.windowId}`;
    marks.set(key, [...marks.get(key) ?? [], names.get(id) ?? '']);
  }
  return marks;
}
