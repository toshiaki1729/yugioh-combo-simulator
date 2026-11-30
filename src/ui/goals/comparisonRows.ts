import { routeScreenMessages as routeWords } from '../route/routeScreenMessages';
import { buildDifferences } from './comparisonDifferences';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
import type { ComparisonSessions } from './comparisonSessions';
import {
  describeCards, describeMissingSide, describeUnknown, readPair, toLines, toLinesOrNone,
  type BranchComparison, type ComparisonBlock, type ComparisonSide, type ComparisonSideName,
} from './comparisonSides';
import { describeGoalLines } from './goalRows';

function buildGoals(comparison: BranchComparison, hasGoals: boolean): ComparisonBlock {
  const heading = words.headings.goals;
  if (!hasGoals) {
    const noGoals: ComparisonSide = { kind: 'unknown', text: words.noGoals };
    return { heading, rows: [{ before: noGoals, after: noGoals }] };
  }
  return { heading, rows: [readPair(comparison, comparison.goals,
    evaluation => toLines(describeGoalLines(evaluation)))] };
}

// 妨害の内訳は、書いたとおり（改行と前後の空白を含む）に出す。
function buildBreakdowns(comparison: BranchComparison): ComparisonBlock {
  const toSide = (text: string): ComparisonSide => (text ? { kind: 'text', text }
    : { kind: 'unknown', text: words.noBreakdown });
  return { heading: words.headings.interruptions,
    rows: [readPair(comparison, comparison.interruptions, text => toSide(text))] };
}

// 手札は、片方の着地点にだけあるカード（使えるか「使わない」かの違いを含む）を両側に分けて出す。
function buildHand(comparison: BranchComparison, sessions: ComparisonSessions): ComparisonBlock {
  const { hand } = comparison;
  const heading = words.headings.hand;
  if (!hand) return { heading, rows: [], note: describeMissingSide(comparison) };
  const before = [...hand.available.removed, ...hand.reserved.removed];
  const after = [...hand.available.added, ...hand.reserved.added];
  if (!before.length && !after.length) return { heading, rows: [], note: words.noDifference };
  return { heading, rows: [{ before: toLinesOrNone(describeCards(sessions.before, before)),
    after: toLinesOrNone(describeCards(sessions.after, after)) }] };
}

type FollowUps = NonNullable<BranchComparison['followUps']['after']>;

function describeEffects(effects: FollowUps['provenEffects']) {
  return (effects ?? []).map(effect =>
    routeWords.effectOf(effect.cardName, effect.effect.printedLabel));
}

// 確かめて発動できる効果と、記録で使っていないだけの効果を分けて出す。
function buildFollowUps(comparison: BranchComparison, sessions: ComparisonSessions):
  ComparisonBlock {
  const { followUps } = comparison;
  const rowOf = (label: string,
    read: (value: FollowUps, side: ComparisonSideName) => readonly string[]) =>
    readPair(comparison, followUps, (value, side) => toLinesOrNone(read(value, side)), label);
  return { heading: words.headings.followUps, rows: [
    rowOf(words.remainingCards, (value, side) => describeCards(sessions[side], value.cards)),
    rowOf(words.provenEffects, value => describeEffects(value.provenEffects)),
    rowOf(words.unusedEffects, value => describeEffects(value.unusedEffects)),
  ] };
}

function buildDraws(comparison: BranchComparison): ComparisonBlock {
  return { heading: words.headings.draws, rows: [readPair(comparison,
    comparison.opponentDrawCount, count => toLines([words.drawCount(count)]))] };
}

// 確かめ直しが必要な側は、止まった手より前の仮定しか読めないため、「なし」ではなく分からないとする。
function buildAssumptions(comparison: BranchComparison): ComparisonBlock {
  const toSide = (values: readonly string[], side: ComparisonSideName) =>
    (comparison[side]?.status === 'blocked' ? describeUnknown(comparison[side])
      : toLinesOrNone(values));
  return { heading: words.headings.assumptions,
    rows: [readPair(comparison, comparison.assumptions, toSide)] };
}

/**
 * 比較のモデルを、見出しの順（目標・妨害の内訳・手札・後続・違う領域・相手に与えたドロー・仮定）
 * の行にする。違いはモデルが求めたものをそのまま並べ、画面では求め直さない。各側のカードと効果は、
 * その側の版の盤面（sessions）で名前を付ける。
 */
export function listComparisonBlocks(comparison: BranchComparison, sessions: ComparisonSessions,
  hasGoals: boolean): ComparisonBlock[] {
  return [buildGoals(comparison, hasGoals), buildBreakdowns(comparison),
    buildHand(comparison, sessions), buildFollowUps(comparison, sessions),
    buildDifferences(comparison, sessions), buildDraws(comparison),
    buildAssumptions(comparison)];
}
