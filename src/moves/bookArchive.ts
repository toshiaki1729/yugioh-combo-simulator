import {
  branchKey, getArchivedLanding, getProcessingLabels, matchesRecord, readArchive, refuseRecord,
  rejudgeBranch,
  SAVE_FORMAT_VERSION, shareLandingBoard, type BaselineReference,
  type Branch, type BranchId, type BranchRejudgment,
  type Catalog, type DecodeResult, type HistoricalView, type HistoryNode,
  type Landing, type NodeId, type ReadArchive, type RouteArchive,
} from '../core';
import { BASELINE_BRANCH_ID, getBookNode, getBookRevision, type BookActionViewProblem,
  type BookBranchRef, type BookRevision, type RouteBook } from './routeBook';
import { refuseMove } from './moveMessages';
import { findBlockedAction } from './bookHistory';
import { getComparisonReferences } from './branchAnnotations';

type TipMember = { branch: Branch; landing?: Landing; pathConditions?: readonly string[] };

/** 実行部が読めない場合も、記録した着地点からその枝の手動処理の表示を付ける。 */
export function withRecordedLanding(view: HistoricalView, landing: Landing) {
  const labels = getProcessingLabels({ mode: 'automatic' }, landing.manualNodeIds);
  return { ...view, landing, labels: [...new Set([...view.labels, ...labels])] };
}

function attachLandings<T extends Partial<HistoryNode>>(record: T, members: readonly TipMember[]) {
  const first = members.find(member => member.landing)?.landing;
  // 表示部が壊れた手順もそのまま渡し、readArchive がその手順に診断を付ける。
  if (!first || !Array.isArray(record?.historical?.labels)) return record;
  const historical = withRecordedLanding(record.historical, first);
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

/** 空の版をさかのぼれない場合は、保存済みの参照だけを比較に使う。 */
export function findArchiveBaseline(book: RouteBook): DecodeResult<BaselineReference> {
  let current = getBookRevision(book, BASELINE_BRANCH_ID);
  while (current.ok) {
    const { id, revision, tip, previousRevision } = current.value.branch;
    if (tip) return { ok: true, value: { id, revision, tip } };
    if (!previousRevision) return refuseMove('empty-route', ['nodes']);
    current = getBookRevision(book, { id, revision: previousRevision });
  }
  const pin = book.damage?.baseline;
  return pin ? { ok: true, value: pin } : current;
}

function collectBookRecords(book: RouteBook, tips = new Map<NodeId, TipMember[]>()) {
  const found = findArchiveBaseline(book);
  if (!found.ok) return found;
  const baseline = found.value;
  const anchor = book.revisions[branchKey(baseline)];
  const branches: Branch[] = [];
  for (const value of Object.values(book.revisions)) {
    const { tip } = value.branch;
    if (!tip) continue;
    const { parent: landingParent } = getComparisonReferences(book, value);
    const branch = { ...value.branch, tip, ...(landingParent && { landingParent }) };
    if (value === anchor) branches.unshift(branch);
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
      ({ id, revision })), baseline };
  return { ok: true, value: { index, nodes, branches, evidence: book.evidence,
    decks: [book.deck], openings: [book.opening] } } as const;
}

/** 欠けた記録を補って完全なアーカイブとして渡さない。 */
export function getBookArchive(book: RouteBook): DecodeResult<RouteArchive> {
  if (book.damage) return refuseMove('archive-unavailable', ['revisions']);
  return collectBookRecords(book);
}

/** 一つの枝の不備を、ほかの枝の読み取り失敗にしない。 */
export function readBookArchive(book: RouteBook) {
  const tips = new Map<NodeId, TipMember[]>();
  const archive = collectBookRecords(book, tips);
  if (!archive.ok) return archive;
  if (!book.damage) return readArchive(archive.value);
  const { partialNodes } = book.damage;
  const { index, nodes } = archive.value;
  const nodeIds = [...index.nodeIds, ...partialNodes.map(row => row.id)];
  const parts = partialNodes.map(({ id, executable, historical }) =>
    attachLandings({ executable, historical }, tips.get(id) ?? []));
  return readArchive({ ...archive.value, index: { ...index, nodeIds },
    nodes: [...nodes, ...parts] });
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
      const labels = getBookNode(book, id)?.historical?.labels ?? history.labels;
      const row = { ...history, labels };
      return [id === revision.branch.tip && landing ? withRecordedLanding(row, landing) : row];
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
