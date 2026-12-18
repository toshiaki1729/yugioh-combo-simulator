import { branchKey, refuseRecord, type BranchId, type DecodeResult, type NodeId } from '../core';
import { bindBookEditor, updateBookSession } from './bookEditor';
import { BASELINE_BRANCH_ID, getBookRevision, refuseDamagedRoute, type BookEditor,
  type BookRevision, type RouteBook } from './routeBook';
import { refuseMove } from './moveMessages';
import { undoPlayerAction } from './routeSession';
import { checkBranchStop } from './branchAnnotations';

/** 分岐で選び直した元の手順も、元の枝から取り消せない。 */
function listBranchDependencies(revision: BookRevision) {
  const ids = new Set(revision.actions.flat());
  const { fork } = revision.branch;
  if (fork) ids.add(fork.nodeId);
  if (fork?.kind === 'decision') ids.add(fork.originNodeId);
  return [...ids];
}

function keepReferencedNodes(book: RouteBook): RouteBook {
  const needed = new Set<NodeId>();
  for (const revision of Object.values(book.revisions)) {
    for (const id of listBranchDependencies(revision)) needed.add(id);
    if (revision.landing?.baseline) needed.add(revision.landing.baseline.tip);
    if (revision.landing?.parent) needed.add(revision.landing.parent.tip);
    if (!revision.edit) continue;
    for (const id of [...revision.edit.target, ...revision.edit.submitted]) needed.add(id);
    for (const step of revision.edit.steps) {
      needed.add(step.nodeId);
      if (step.previousNodeId) needed.add(step.previousNodeId);
    }
  }
  for (const id of needed) {
    const node = book.nodes[id]?.executable;
    if (node?.choiceOrigin) needed.add(node.choiceOrigin.nodeId);
    if (node?.parentId) needed.add(node.parentId);
    if (node?.revisionOf) needed.add(node.revisionOf);
  }
  const nodes = Object.fromEntries(Object.entries(book.nodes).filter(([id]) =>
    needed.has(id as NodeId)));
  return { ...book, nodes };
}

/** 他の現行の枝が使う手順と、この枝の分岐点までの操作は残す。 */
export function undoBookAction(editor: BookEditor): DecodeResult<BookEditor> {
  const { book, ref, session } = editor;
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const found = getBookRevision(book, ref);
  if (!found.ok) return found;
  const stopped = checkBranchStop(book, ref);
  if (stopped) return stopped;
  const last = session.actions.at(-1);
  if (editor.repair?.forkProblem) return refuseMove('undo-at-fork', ['actions']);
  if (!last) return refuseMove('empty-route', ['actions']);
  const ids = new Set(last.nodeIds);
  const { fork } = found.value.branch;
  const boundary = fork?.kind === 'choice' ? fork.alternativeNodeId ?? fork.nodeId : fork?.nodeId;
  if (boundary && ids.has(boundary)) return refuseMove('undo-at-fork', ['actions']);
  const shared = Object.values(book.revisions).some(row =>
    row.branch.id !== ref.id && row.branch.revision === book.heads[row.branch.id]
    && listBranchDependencies(row).some(id => ids.has(id)));
  if (shared) return refuseMove('undo-shared-action', ['actions']);
  const updated = updateBookSession(editor, undoPlayerAction(session));
  const pruned = keepReferencedNodes(updated.book);
  return { ok: true, value: bindBookEditor(pruned, pruned.revisions[branchKey(updated.ref)],
    updated.session) };
}

/** 確認前に削除対象の子孫を列挙する。先頭が指定した枝。 */
export function previewBookDeletion(book: RouteBook, id: BranchId): DecodeResult<BranchId[]> {
  const refused = refuseDamagedRoute(book);
  if (refused) return refused;
  if (id === BASELINE_BRANCH_ID) return refuseMove('delete-baseline', ['heads', id]);
  const head = getBookRevision(book, id);
  if (!head.ok) return head;
  const removed = new Set([id]);
  for (const parent of removed) {
    for (const { branch, parent: origin } of Object.values(book.revisions)) {
      if (origin?.id === parent && book.heads[branch.id] === branch.revision) {
        removed.add(branch.id);
      }
    }
  }
  return { ok: true, value: [...removed] };
}

/** 確認した枝とその子孫の現行版を外し、過去の版が参照する経路を保持する。 */
export function deleteBookBranch(book: RouteBook, id: BranchId): DecodeResult<RouteBook> {
  const plan = previewBookDeletion(book, id);
  if (!plan.ok) return plan;
  const heads = { ...book.heads };
  const removed = new Set<string>();
  for (const id of plan.value) {
    removed.add(branchKey({ id, revision: heads[id] }));
    delete heads[id];
  }
  const kept = new Set(Object.keys(book.revisions).filter(key => !removed.has(key)));
  for (const key of kept) {
    const revision = book.revisions[key];
    if (!revision) return refuseRecord('missing-entry', ['revisions'], key);
    const { parent, branch, landing } = revision;
    if (parent) kept.add(branchKey(parent));
    if (branch.previousRevision) {
      kept.add(branchKey({ id: branch.id, revision: branch.previousRevision }));
    }
    const comparison = landing ?? revision.stopped;
    if (comparison?.baseline) kept.add(branchKey(comparison.baseline));
    if (comparison?.parent) kept.add(branchKey(comparison.parent));
    if (revision.edit) kept.add(branchKey(revision.edit.source));
    if (revision.change.kind === 'restore') kept.add(branchKey(revision.change.source));
    const review = book.forkReviews?.[key];
    if (review) kept.add(branchKey(review));
  }
  const revisions = Object.fromEntries(Object.entries(book.revisions)
    .filter(([key]) => kept.has(key)));
  return { ok: true, value: keepReferencedNodes({ ...book, heads, revisions,
    saveRevision: (BigInt(book.saveRevision) + 1n).toString() }) };
}
