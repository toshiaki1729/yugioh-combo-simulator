import type { InstanceId, LandingCard } from '../../core';
import type { RouteSession } from '../../moves';
import { describeRestriction, describeUsage } from '../route/landingLabels';
import { routeScreenMessages as routeWords, type BoardZone } from '../route/routeScreenMessages';
import { nameRouteCard } from '../route/cardNames';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
import type { ComparisonSessions } from './comparisonSessions';
import {
  describeCards, describeMissingSide, toLinesOrNone, type BranchComparison, type ComparisonBlock,
  type ComparisonRow,
} from './comparisonSides';

type Differences = NonNullable<BranchComparison['differences']>;
type Change<T> = { removed: readonly T[]; added: readonly T[] };

type Describe<T> = (values: readonly T[], names: RouteSession) => string[];

// 片方にだけあるものを、無誘発ルートの側（removed）と枝の側（added）に分けた 1 行にする。各側は
// その側の版の盤面で名前を付ける。
function rowOf<T>(label: string, change: Change<T>, sessions: ComparisonSessions,
  describe: Describe<T>): ComparisonRow[] {
  if (!change.removed.length && !change.added.length) return [];
  return [{ label, before: toLinesOrNone(describe(change.removed, sessions.before)),
    after: toLinesOrNone(describe(change.added, sessions.after)) }];
}

// 手札は「手札」の見出しに、素材は「素材」の行に出すため、領域の行からは除く。
function listZoneRows(differences: Differences, sessions: ComparisonSessions) {
  return differences.zones.filter(row => row.zone !== 'hand' && row.zone !== 'material')
    .flatMap(row => rowOf(routeWords.zones[row.zone as BoardZone], row, sessions,
      (cards, names) => describeCards(names, cards)));
}

function nameNegated(comparison: BranchComparison, names: RouteSession, instanceId: InstanceId) {
  const cards: LandingCard[] = [...comparison.before?.landing?.cards ?? [],
    ...comparison.after.landing?.cards ?? []];
  const card = cards.find(row => row.instanceId === instanceId);
  return routeWords.effectOf(card ? nameRouteCard(names, card) : '', undefined);
}

function listOtherRows(comparison: BranchComparison, differences: Differences,
  sessions: ComparisonSessions) {
  const { negatedEffects, faceDownExtraCount } = differences;
  const counts = faceDownExtraCount && { removed: [faceDownExtraCount.before],
    added: [faceDownExtraCount.after] };
  return [
    ...rowOf(words.materials, differences.materials, sessions,
      (cards, names) => describeCards(names, cards)),
    ...rowOf(words.usages, differences.usages, sessions,
      (usages, names) => usages.map(usage => describeUsage(names, usage))),
    ...rowOf(words.restrictions, differences.restrictions, sessions,
      (entries, names) => entries.map(entry => describeRestriction(names, entry))),
    ...(negatedEffects ? rowOf(words.negatedEffects, negatedEffects, sessions,
      (entries, names) => entries.map(entry =>
        nameNegated(comparison, names, entry.occurrence.instanceId))) : []),
    ...rowOf(words.manualMoves, differences.manualNodeIds, sessions,
      ids => (ids.length ? [words.manualCount(ids.length)] : [])),
    ...rowOf(words.unresolved, differences.unresolved, sessions, notes => [...notes]),
    ...(counts ? rowOf(words.faceDownExtra, counts, sessions, values => values.map(value =>
      (value === undefined ? words.unknown.landed : routeWords.faceDownCount(value)))) : []),
  ];
}

/**
 * 違う領域。compareLandings の違い（領域ごとのカード・素材・使用回数・制約・無効・手動処理・
 * 未解決の事項）と、裏側のエクストラデッキの枚数を、そのまま行にする。
 */
export function buildDifferences(comparison: BranchComparison, sessions: ComparisonSessions):
  ComparisonBlock {
  const heading = words.headings.differences;
  const { differences } = comparison;
  if (!differences) return { heading, rows: [], note: describeMissingSide(comparison) };
  const rows = [...listZoneRows(differences, sessions),
    ...listOtherRows(comparison, differences, sessions)];
  return rows.length ? { heading, rows } : { heading, rows: [], note: words.noDifference };
}
