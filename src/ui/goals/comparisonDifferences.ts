import type { Catalog, InstanceId } from '../../core';
import { describeRecordedRestriction, describeRecordedUsage } from '../route/landingLabels';
import { routeScreenMessages as routeWords, type BoardZone } from '../route/routeScreenMessages';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
import {
  describeCards, describeMissingSide, toLinesOrNone, type BranchComparison, type ComparisonBlock,
  type ComparisonRow, type ComparisonSideName,
} from './comparisonSides';

type Differences = NonNullable<BranchComparison['differences']>;
type Change<T> = { removed: readonly T[]; added: readonly T[] };

type Describe<T> = (values: readonly T[], side: ComparisonSideName) => string[];

// 片方にだけあるものを、無誘発ルートの側（removed）と枝の側（added）に分けた 1 行にする。各側は
// その側の版の盤面で名前を付ける。
function rowOf<T>(label: string, change: Change<T>, describe: Describe<T>): ComparisonRow[] {
  if (!change.removed.length && !change.added.length) return [];
  return [{ label, before: toLinesOrNone(describe(change.removed, 'before')),
    after: toLinesOrNone(describe(change.added, 'after')) }];
}

// 手札は「手札」の見出しに、素材は「素材」の行に出すため、領域の行からは除く。
function listZoneRows(differences: Differences, catalog: Catalog) {
  return differences.zones.filter(row => row.zone !== 'hand' && row.zone !== 'material')
    .flatMap(row => rowOf(routeWords.zones[row.zone as BoardZone], row,
      cards => describeCards(catalog, cards)));
}

function nameNegated(comparison: BranchComparison, side: ComparisonSideName,
  instanceId: InstanceId) {
  const card = comparison[side]?.landing?.cards.find(row => row.instanceId === instanceId);
  return card?.identity.kind === 'known'
    ? routeWords.effectOf(card.displayName, undefined) : words.unknownEffect;
}

function listOtherRows(comparison: BranchComparison, differences: Differences,
  catalog: Catalog) {
  const { negatedEffects, faceDownExtraCount } = differences;
  const counts = faceDownExtraCount && { removed: [faceDownExtraCount.before],
    added: [faceDownExtraCount.after] };
  return [
    ...rowOf(words.materials, differences.materials, cards => describeCards(catalog, cards)),
    ...rowOf(words.usages, differences.usages,
      usages => usages.map(usage => describeRecordedUsage(catalog, usage))),
    ...rowOf(words.restrictions, differences.restrictions,
      (entries, side) => entries.map(entry =>
        describeRecordedRestriction(comparison[side]!, entry))),
    ...(negatedEffects ? rowOf(words.negatedEffects, negatedEffects,
      (entries, side) => entries.map(entry =>
        nameNegated(comparison, side, entry.occurrence.instanceId))) : []),
    ...rowOf(words.manualMoves, differences.manualNodeIds,
      ids => (ids.length ? [words.manualCount(ids.length)] : [])),
    ...rowOf(words.unresolved, differences.unresolved, notes => [...notes]),
    ...(counts ? rowOf(words.faceDownExtra, counts, values => values.map(value =>
      (value === undefined ? words.unknown.landed : routeWords.faceDownCount(value)))) : []),
  ];
}

/**
 * 違う領域。compareLandings の違い（領域ごとのカード・素材・使用回数・制約・無効・手動処理・
 * 未解決の事項）と、裏側のエクストラデッキの枚数を、そのまま行にする。
 */
export function buildDifferences(comparison: BranchComparison, catalog: Catalog):
  ComparisonBlock {
  const heading = words.headings.differences;
  const { differences } = comparison;
  if (!differences) return { heading, rows: [], note: describeMissingSide(comparison) };
  const rows = [...listZoneRows(differences, catalog),
    ...listOtherRows(comparison, differences, catalog)];
  return rows.length ? { heading, rows } : { heading, rows: [], note: words.noDifference };
}
