import {
  branchKey, getArchivedLanding, getProcessingLabels, matchesRecord, readArchive, refuseRecord,
  rejudgeBranch,
  SAVE_FORMAT_VERSION, shareLandingBoard, type Branch, type BranchId, type BranchRejudgment,
  type Catalog, type DecodeResult, type HistoricalView, type HistoryNode,
  type Landing, type NodeId, type ReadArchive, type RouteArchive,
} from '../core';
import { BASELINE_BRANCH_ID, getBookRevision, type BookActionViewProblem, type BookBranchRef,
  type BookRevision, type RouteBook } from './routeBook';
import { refuseMove } from './moveMessages';
import { findBlockedAction } from './bookHistory';
import { getComparisonReferences } from './branchAnnotations';

type TipMember = { branch: Branch; landing?: Landing; pathConditions?: readonly string[] };

function attachLandings(record: HistoryNode, members: readonly TipMember[]) {
  const first = members.find(member => member.landing)?.landing;
  // 表示部が壊れた手順もそのまま渡し、readArchive がその手順に診断を付ける。
  if (!first || !Array.isArray(record?.historical?.labels)) return record;
  const historical = { ...record.historical, landing: first,
    labels: [...new Set([...record.historical.labels,
      ...getProcessingLabels({ mode: 'automatic' }, first.manualNodeIds)])] };
  if (members.length === 1) return { ...record, historical };
  const refs: NonNullable<HistoricalView['landingBranches']>[number][] = [];
  let primary = first, alternateLanding;
  for (const { branch, landing, pathConditions = [] } of members) {
    if (!landing) continue;
    const { id, revision } = branch;
    branch.notes ??= { interruptionDetails: landing.interruptionDetails,
      unresolved: landing.unresolved.filter(item => !pathConditions.includes(item)),
      ...(landing.stopReason !== undefined && { stopReason: landing.stopReason }) };
    const viewer = landing.viewer ?? 'self';
    branch.landingViewer = viewer;
    if (landing.goal) branch.goal ??= landing.goal;
    if (landing === first) primary = shareLandingBoard(first, pathConditions);
    else if (viewer !== (first.viewer ?? 'self')) {
      alternateLanding ??= shareLandingBoard(landing, pathConditions);
    }
    const board = viewer === (first.viewer ?? 'self') ? first : alternateLanding;
    const otherBaseline = landing.baseline && !matchesRecord(landing.baseline, board?.baseline);
    refs.push({ id, revision, ...(otherBaseline && { baseline: landing.baseline }) });
  }
  return { ...record, historical: { ...historical, landingBranches: refs,
    landing: primary, ...(alternateLanding && { alternateLanding }) } };
}

/** 全版の索引を正本のキーから組む。壊れた実行部も復号せずそのまま渡す。 */
export function getBookArchive(book: RouteBook): DecodeResult<RouteArchive> {
  const current = getBookRevision(book, BASELINE_BRANCH_ID);
  if (!current.ok) return current;
  let baseline = current.value.branch;
  while (!baseline.tip && baseline.previousRevision) {
    const previous = getBookRevision(book, { id: baseline.id,
      revision: baseline.previousRevision });
    if (!previous.ok) return previous;
    baseline = previous.value.branch;
  }
  if (!baseline.tip) return refuseMove('empty-route', ['nodes']);
  const branches: Branch[] = [];
  const tips = new Map<NodeId, TipMember[]>();
  for (const value of Object.values(book.revisions)) {
    const { tip } = value.branch;
    if (!tip) continue;
    const { parent: landingParent } = getComparisonReferences(book, value);
    const branch = { ...value.branch, tip, ...(landingParent && { landingParent }) };
    if (value.branch === baseline) branches.unshift(branch);
    else branches.push(branch);
    const group = tips.get(tip) ?? [];
    group.push({ branch, landing: value.landing, pathConditions: value.pathConditions });
    tips.set(tip, group);
  }
  const ids = Object.keys(book.nodes) as NodeId[];
  const nodes = ids.map(id => attachLandings(book.nodes[id], tips.get(id) ?? []));
  const { deckId, revision, context } = book.deck;
  const index = { saveFormatVersion: SAVE_FORMAT_VERSION, context, decks: [{ deckId, revision }],
    openingIds: [book.opening.id], nodeIds: ids, branches: branches.map(({ id, revision }) =>
      ({ id, revision })), baseline: { id: baseline.id, revision: baseline.revision,
      tip: baseline.tip } };
  return { ok: true, value: { index, nodes, branches, evidence: book.evidence,
    decks: [book.deck], openings: [book.opening] } };
}

/** 一つの枝の不備を、ほかの枝の読み取り失敗にしない。 */
export function readBookArchive(book: RouteBook) {
  const archive = getBookArchive(book);
  return archive.ok ? readArchive(archive.value) : archive;
}

/** 指定位置からの操作だけを取り出し、読めない手順の位置と診断を残す。 */
export function readBookActionViews(book: RouteBook, archive: ReadArchive, revision: BookRevision,
  firstActionIndex: number, landing?: Landing) {
  const records = new Map(archive.index.nodeIds.map((id, i) => [id, archive.nodes[i]]));
  const problems: BookActionViewProblem[] = [];
  const rows = revision.actions.slice(firstActionIndex).map((group, offset) =>
    group.flatMap((id, nodeIndex) => {
      const view = records.get(id)?.historical ?? refuseRecord('missing-entry', ['nodes'], id);
      if (!view.ok) {
        problems.push({ actionIndex: firstActionIndex + offset, nodeIndex, nodeId: id,
          diagnostic: view.diagnostic });
        return [];
      }
      const { landing: shared, landingBranches, alternateLanding, ...history } = view.value;
      return [id === revision.branch.tip && landing ? { ...history, landing }
        : { ...history, labels: book.nodes[id].historical.labels }];
    }));
  return { rows, problems };
}

/** 当時の操作ごとに閲覧用記録を返す。実行部や現在の定義は必要としない。 */
export function viewBookRevision(book: RouteBook, target: BranchId | BookBranchRef) {
  const found = getBookRevision(book, target);
  if (!found.ok) return found;
  const { branch } = found.value;
  if (!branch.tip) {
    return { ok: true, value: { branch, actions: [] as HistoricalView[][],
      landing: undefined } } as const;
  }
  const read = readBookArchive(book);
  if (!read.ok) return read;
  const key = branchKey(branch);
  const saved = read.value.branches.find(row => row.ok && branchKey(row.value) === key);
  if (!saved?.ok) return refuseRecord('missing-entry', ['branches'], branchKey(branch));
  const tip = read.value.nodes[read.value.index.nodeIds.indexOf(branch.tip)]?.historical;
  if (!tip) return refuseRecord('missing-entry', ['nodes'], branch.tip);
  if (!tip.ok) return tip;
  const unavailable = found.value.stopped || findBlockedAction(book, found.value) >= 0;
  const landing = unavailable ? undefined : found.value.landing
    ?? getArchivedLanding(tip.value, saved.value);
  const { rows, problems } = readBookActionViews(book, read.value, found.value, 0, landing);
  if (problems.length) return { ok: false, diagnostic: problems[0].diagnostic } as const;
  return { ok: true, value: { branch, actions: rows, landing } } as const;
}

/** 新しい判定を独立して求め、保存した記録と着地点を保つ。 */
export function rejudgeBookRevision(book: RouteBook, target: BranchId | BookBranchRef,
  catalog: Catalog): DecodeResult<BranchRejudgment> {
  const found = getBookRevision(book, target);
  if (!found.ok) return found;
  if (!found.value.branch.tip) {
    return { ok: true, value: { changed: [], wordingOnly: [], awaitingRecheck: [], manual: [] } };
  }
  const read = readBookArchive(book);
  return read.ok ? rejudgeBranch(read.value, found.value.branch, catalog) : read;
}
