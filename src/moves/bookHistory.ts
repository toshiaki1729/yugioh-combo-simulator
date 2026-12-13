import {
  branchKey, refuseRecord, type BranchId, type DecodeResult, type Diagnostic, type NodeId,
} from '../core';
import { actionEditMessages } from './actionEditMessages';
import { getBookForkReview, getBookRevision, refuseDamagedRoute, writeBookHead,
  type BookBranchRef, type BookRevision, type RouteBook } from './routeBook';

/** 現行版を先頭に、作成時刻と当時どの操作を直したかを表示するための行。 */
export interface BookHistoryEntry extends BookBranchRef {
  createdAt: number;
  isCurrent: boolean;
  change: BookRevision['change'];
  description: string;
  edit?: BookRevision['edit'];
  forkReview?: BookBranchRef;
}

/** 別の枝の比較元や、保持した版の分岐元を上書きしない。 */
export function isRevisionReferenced(book: RouteBook, previous: BookRevision, isUndo: boolean) {
  const { branch } = previous;
  return Object.values(book.revisions).some(row => {
    const comparison = row.landing ?? row.stopped;
    if (row !== previous && [comparison?.baseline, comparison?.parent].some(pin =>
      pin?.id === branch.id && pin.revision === branch.revision && pin.tip === branch.tip)) {
      return true;
    }
    const isRetained = row.branch.revision !== book.heads[row.branch.id];
    return isUndo && isRetained && row.parent?.id === branch.id
      && row.parent.revision === branch.revision;
  });
}

/** 同時刻の訂正や復元も、時計の順序に頼らず、置き換えられた版を順にたどる。 */
export function listBookRevisions(book: RouteBook, target: BranchId | BookBranchRef):
  DecodeResult<BookHistoryEntry[]> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const entries: BookHistoryEntry[] = [];
  const visited = new Set<string>();
  let found = getBookRevision(book, target);
  while (found.ok) {
    const { branch, createdAt, edit, change } = found.value;
    const { id, revision, previousRevision } = branch;
    if (visited.has(revision)) return refuseRecord('parent-cycle', ['revisions'], revision);
    visited.add(revision);
    const words = actionEditMessages.changes;
    const base = found.value.baseActionCount
      ?? (change.kind === 'create' ? 0 : found.value.actions.length);
    const delta = found.value.actions.length - base;
    const count = delta < 0 ? words.removed(-delta) : words.added(delta);
    let description: string;
    if (change.kind === 'continue' || change.kind === 'undo') {
      description = delta ? count : words.sameCount;
    } else {
      if ('actionIndex' in change) description = words[change.kind](change.actionIndex + 1);
      else if (change.kind === 'restore') description = words.restore(change.source.revision);
      else description = words[change.kind];
      if (delta) description = words.withCount(description, count);
    }
    const forkReview = getBookForkReview(book, branch);
    entries.push({ id, revision, createdAt, isCurrent: book.heads[id] === revision,
      change, description, ...(edit && { edit }), ...(forkReview && { forkReview }) });
    if (!previousRevision) return { ok: true, value: entries };
    found = getBookRevision(book, { id, revision: previousRevision });
  }
  return found;
}

/** 閲覧した版の経路と注記をそのまま使い、復元直前の現行版も履歴に残す。 */
export function restoreBookRevision(book: RouteBook, source: BookBranchRef):
  DecodeResult<RouteBook> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const archived = getBookRevision(book, source);
  if (!archived.ok) return archived;
  const head = getBookRevision(book, source.id);
  if (!head.ok) return head;
  if (head.value.branch.revision === source.revision) {
    return { ok: false, diagnostic: { code: 'revision-already-current', path: ['heads', source.id],
      reason: actionEditMessages['revision-already-current'] } };
  }
  const counter = BigInt(book.counter) + 1n;
  const branch = { ...archived.value.branch, previousRevision: head.value.branch.revision,
    revision: `revision-${counter}` };
  if (book.revisions[branchKey(branch)]) {
    return refuseRecord('duplicate-id', ['revisions'], branchKey(branch));
  }
  const { edit, ...saved } = archived.value;
  return { ok: true, value: writeBookHead(book, { ...saved, branch,
    change: { kind: 'restore', source: { id: source.id, revision: source.revision } } }, counter) };
}

/** 一操作の途中で止まったときは、その操作に含まれる先行パスも取り直す。 */
export function findBlockedAction(book: RouteBook, value: BookRevision) {
  let failedNodes: Set<NodeId> | undefined;
  return value.actions.findIndex(group => group.some(id => {
    if (book.damage?.held.has(id)) return true;
    const applied = book.nodes[id]?.historical?.operationsApplied;
    if (typeof applied === 'boolean') return !applied;
    // 復元版も同じノードを使うため、表示部が壊れていても訂正時の記録で判別できる。
    failedNodes ??= new Set(Object.values(book.revisions)
      .filter(row => row.branch.id === value.branch.id)
      .flatMap(row => row.edit?.steps.filter(step => step.status !== 'replayed')
        .map(step => step.nodeId) ?? []));
    return failedNodes.has(id);
  }));
}

/** 表示部や訂正元の版が欠けても、保留の理由はルートの記録から読める。 */
export function findReplayHold(book: RouteBook, group: readonly NodeId[]) {
  if (!book.damage) return;
  for (const id of group) {
    const reason = book.damage.held.get(id);
    if (reason) return reason;
  }
}

/** 再確認待ちの操作は先行パスを含めて再生しない。 */
export function readReplayActions(book: RouteBook, revision: BookRevision, stopBefore?: NodeId):
  DecodeResult<{ actions: BookRevision['actions']; stopBefore?: NodeId; failure?: Diagnostic }> {
  const blocked = book.damage?.blocked.get(branchKey(revision.branch));
  if (blocked) return { ok: false, diagnostic: blocked };
  const { actions } = revision;
  const index = stopBefore
    ? actions.findIndex(group => group.includes(stopBefore)) : actions.length;
  if (index < 0) return refuseRecord('missing-entry', ['actions'], stopBefore);
  if (book.damage) {
    const first = findBlockedAction(book, revision);
    const group = actions[first];
    if (group && (first < index || (first === index && stopBefore !== group[0]))) {
      const failure = findReplayHold(book, group)
        ?? refuseRecord('missing-entry', ['actions', first]).diagnostic;
      return { ok: true, value: {
        actions: actions.slice(0, first), stopBefore: group[0], failure,
      } };
    }
  }
  if (!stopBefore) return { ok: true, value: { actions } };
  const final = actions[index].slice(0, actions[index].indexOf(stopBefore));
  const prefix = [...actions.slice(0, index), ...(final.length ? [final] : [])];
  return { ok: true, value: { actions: prefix, stopBefore } };
}
