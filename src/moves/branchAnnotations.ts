import { branchKey, decodeHistoryNode, type BaselineReference, type BranchId,
  type DecodeResult } from '../core';
import { findBlockedAction } from './bookHistory';
import { goalMessages as words } from './goalMessages';
import { BASELINE_BRANCH_ID, getBookRevision, refuseDamagedRoute, writeBookHead,
  type BookBranchRef, type BookRevision, type RouteBook } from './routeBook';

/** 改行と空白を含む Unicode コードポイント数。 */
export const MAX_INTERRUPTION_LENGTH = 2000;

/** 停止と再開は着地点の有無とは別の明示操作。 */
export type BranchAnnotation = { kind: 'breakdown'; text: string }
  | { kind: 'stop'; reason?: string } | { kind: 'resume' } | { kind: 'mark'; marked: boolean };

/** 空欄への明示的な変更も、配列に記録された 1 件の内訳として扱う。 */
export function hasLandingAnnotation(row: BookRevision) {
  const notes = row.branch.notes ?? row.landing;
  return !!row.stopped || notes?.stopReason !== undefined || !!notes?.interruptionDetails.length;
}

/** 枝を作った最初の相手の発動を特定する。同じ窓の別の応手に印を移さない。 */
export function getBookReply(book: Pick<RouteBook, 'nodes' | 'damage'>,
  row: Pick<BookRevision, 'branch' | 'actions' | 'parent' | 'markedCard'>) {
  const { fork } = row.branch;
  if (fork?.kind !== 'window') return;
  const ids = row.actions.flat();
  const index = ids.indexOf(fork.nodeId);
  if (index < 0 || !ids[index + 1]) return;
  const reply = decodeHistoryNode(book.nodes[ids[index + 1]]);
  if (!reply.ok) {
    // 誘発と窓の印は、手順とは別に枝の版にも記録されている。
    if (book.damage && row.markedCard && row.branch.criticalWindows.includes(fork.windowId)) {
      return { ...fork, konamiId: row.markedCard, marked: true, parent: row.parent };
    }
    return;
  }
  const point = reply.value.executable.lifecycle;
  if (point.kind !== 'activate' || point.link.actor !== 'opponent'
    || point.respondsTo?.id !== fork.windowId) return;
  const source = reply.value.executable.premises.flatMap(premise => premise.kind === 'introduce'
    ? premise.cards : []).find(card => card.instanceId === point.link.source.instanceId);
  const konamiId = source?.identity.kind === 'known'
    ? source.identity.konamiId : point.link.effect.konamiId;
  const marked = row.branch.criticalWindows.includes(fork.windowId)
    && (row.markedCard === undefined || row.markedCard === konamiId);
  return { ...fork, konamiId, marked, parent: row.parent };
}

/** 訂正・取り消しで印を付けた誘発が消えたら、その窓を別のカードの印にしない。 */
export function retainReplyMark<T extends Omit<BookRevision, 'createdAt'>>(
  book: Pick<RouteBook, 'nodes'>, row: T) {
  const fork = row.branch.fork;
  if (row.markedCard === undefined || fork?.kind !== 'window'
    || getBookReply(book, row)?.marked) return row;
  const { markedCard, ...rest } = row;
  const criticalWindows = row.branch.criticalWindows.filter(window => window !== fork.windowId);
  return { ...rest, branch: { ...row.branch, criticalWindows },
    ...(row.landing && { landing: { ...row.landing, criticalWindows } }) };
}

/** 比較元の枝の現行版と先端を一組で固定する。 */
export function getBaselineReference(book: RouteBook, source = BASELINE_BRANCH_ID):
  BaselineReference | undefined {
  const found = getBookRevision(book, source);
  if (!found.ok) return;
  const { id, revision, tip } = found.value.branch;
  if (tip) return { id, revision, tip };
}

/** 着地点や停止の記録があれば、その時点の比較元に固定する。 */
export function getComparisonReferences(book: RouteBook, row: BookRevision) {
  if (row.stopped) return row.stopped;
  if (row.landing) return row.landing;
  const baseline = getBaselineReference(book);
  const parent = row.parent && getBaselineReference(book, row.parent.id);
  return { ...(baseline && { baseline }), ...(parent && { parent }) };
}

/** 閲覧専用のルートや停止した枝は、編集用のセッションから着地・続行できない。 */
export function checkBranchStop(book: RouteBook, ref: BookBranchRef) {
  if (book.damage) return refuseDamagedRoute(book);
  if (book.revisions[branchKey(ref)]?.stopped) return { ok: false as const,
    diagnostic: { code: 'branch-stopped', reason: words['branch-stopped'], path: ['stopped'] } };
}

/** 一つの枝だけの注記を新しい版に記録し、比較元を含む過去の版を保持する。 */
export function annotateBookBranch(book: RouteBook, id: BranchId, edit: BranchAnnotation):
  DecodeResult<RouteBook> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const found = getBookRevision(book, id);
  if (!found.ok) return found;
  const row = found.value;
  if (edit.kind === 'resume' && !row.stopped) return { ok: true, value: book };
  const { landingFacts, landing, stopped, markedCard, ...rest } = row;
  const counter = BigInt(book.counter) + 1n;
  const branch = { ...row.branch, previousRevision: row.branch.revision,
    revision: `revision-${counter}` };
  const notes = branch.notes ?? { interruptionDetails: landing?.interruptionDetails ?? [],
    unresolved: landing?.unresolved.filter(note => !row.pathConditions?.includes(note)) ?? [] };
  let next: BookRevision = { ...row, branch, change: { kind: 'revision' } };
  if (edit.kind === 'breakdown') {
    if (!landing || stopped || findBlockedAction(book, row) >= 0) return { ok: false,
      diagnostic: { code: 'no-landing', path: ['landing'], reason: words['no-landing'] } };
    if ([...edit.text].length > MAX_INTERRUPTION_LENGTH) return { ok: false,
      diagnostic: { code: 'breakdown-too-long', path: ['notes', 'interruptionDetails'],
        reason: words['breakdown-too-long'](MAX_INTERRUPTION_LENGTH) } };
    const interruptionDetails = [edit.text];
    branch.notes = { ...notes, interruptionDetails };
    next = { ...next, landing: { ...landing, interruptionDetails } };
  } else if (edit.kind === 'mark') {
    const reply = getBookReply(book, row);
    if (!reply) return { ok: false, diagnostic: { code: 'no-opponent-reply',
      path: ['fork'], reason: words['no-opponent-reply'] } };
    const windows = branch.criticalWindows.filter(window => window !== reply.windowId);
    if (edit.marked) windows.push(reply.windowId);
    branch.criticalWindows = windows;
    next = { ...rest, branch, change: { kind: 'revision' }, ...(stopped && { stopped }),
      ...(edit.marked && { markedCard: reply.konamiId }), ...(landingFacts && { landingFacts }),
      ...(landing && { landing: { ...landing, criticalWindows: windows } }) };
  } else {
    const { stopReason, ...remainingNotes } = notes;
    branch.notes = remainingNotes;
    if (edit.kind === 'stop' && edit.reason !== undefined) branch.notes.stopReason = edit.reason;
    const { baseline, parent } = getComparisonReferences(book, row);
    next = { ...rest, branch, change: { kind: 'revision' },
      ...(markedCard !== undefined && { markedCard }),
      ...(edit.kind === 'stop' && { stopped: {
        ...(baseline && { baseline }), ...(parent && { parent }) } }) };
  }
  if (id === BASELINE_BRANCH_ID && next.landing && branch.tip) next = { ...next,
    landing: { ...next.landing, baseline: { id, revision: branch.revision, tip: branch.tip } } };
  return { ok: true, value: writeBookHead(book, next, counter) };
}
