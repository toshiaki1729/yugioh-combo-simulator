import type { Catalog } from '../../core';
import { routeScreenMessages as routeWords } from '../route/routeScreenMessages';
import { buildDifferences } from './comparisonDifferences';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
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
  function describeBreakdown(side: ComparisonSideName): ComparisonSide {
    const outcome = comparison[side];
    if (!outcome?.landing) return describeUnknown(outcome);
    if (outcome.availability.breakdown === 'unavailable') return describeUnknown(undefined);
    const text = comparison.interruptions[side];
    return text ? { kind: 'text', text } : { kind: 'unknown', text: words.noBreakdown };
  }
  return { heading: words.headings.interruptions,
    rows: [{ before: describeBreakdown('before'), after: describeBreakdown('after') }] };
}

// 手札は、片方の着地点にだけあるカード（使えるか「使わない」かの違いを含む）を両側に分けて出す。
function buildHand(comparison: BranchComparison, catalog: Catalog): ComparisonBlock {
  const { hand } = comparison;
  const heading = words.headings.hand;
  if (!hand) return { heading, rows: [], note: describeMissingSide(comparison) };
  const before = [...hand.available.removed, ...hand.reserved.removed];
  const after = [...hand.available.added, ...hand.reserved.added];
  if (!before.length && !after.length) return { heading, rows: [], note: words.noDifference };
  return { heading, rows: [{ before: toLinesOrNone(describeCards(catalog, before)),
    after: toLinesOrNone(describeCards(catalog, after)) }] };
}

type FollowUps = NonNullable<BranchComparison['followUps']['after']>;

function describeEffects(effects: FollowUps['provenEffects']) {
  return effects?.map(effect =>
    routeWords.effectOf(effect.cardName, effect.effect.printedLabel));
}

// 確かめて発動できる効果と、記録で使っていないだけの効果を分けて出す。
function buildFollowUps(comparison: BranchComparison, catalog: Catalog):
  ComparisonBlock {
  const { followUps } = comparison;
  const rowOf = (label: string,
    read: (value: FollowUps) => readonly string[] | undefined) =>
    readPair(comparison, followUps, (value, side) => {
      const lines = read(value);
      return lines ? toLinesOrNone(lines) : describeUnknown(comparison[side]);
    }, label);
  return { heading: words.headings.followUps, rows: [
    rowOf(words.remainingCards, value => describeCards(catalog, value.cards)),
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
  const toSide = (values: readonly string[], side: ComparisonSideName): ComparisonSide => {
    const outcome = comparison[side];
    if (outcome?.availability.assumptions === 'unavailable') return describeUnknown(undefined);
    if (outcome?.status === 'blocked') return describeUnknown(outcome);
    return toLinesOrNone(values);
  };
  return { heading: words.headings.assumptions,
    rows: [readPair(comparison, comparison.assumptions, toSide)] };
}

/**
 * 比較のモデルを、見出しの順（目標・妨害の内訳・手札・後続・違う領域・相手に与えたドロー・仮定）
 * の行にする。違いはモデルが求めたものをそのまま並べ、画面では求め直さない。
 */
export function listComparisonBlocks(comparison: BranchComparison, catalog: Catalog,
  hasGoals: boolean): ComparisonBlock[] {
  return [buildGoals(comparison, hasGoals), buildBreakdowns(comparison),
    buildHand(comparison, catalog), buildFollowUps(comparison, catalog),
    buildDifferences(comparison, catalog), buildDraws(comparison),
    buildAssumptions(comparison)];
}
