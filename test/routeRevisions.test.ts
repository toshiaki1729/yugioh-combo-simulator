import { expect, it } from 'vitest';
import { branchKey, type BranchId } from '../src/core';
import {
  getBookRevision, undoBookAction, openBookBranch, prepareActionEdit, publishActionEdit, renameBookBranch,
  startActionEdit, type BookEditor, type RouteBook,
} from '../src/moves';
import { createBookWorkspace } from '../src/ui/route/bookWorkspace';
import {
  getBranchName, hasInheritedForkReview, listBranchNames, listBranchTree,
} from '../src/ui/route/branchRows';
import { listRevisionRows, restoreInBook } from '../src/ui/route/revisionWorkspace';
import { valueOf } from './core/helpers/branchRoute';
import { play } from './moves/routeChoices';
import { catalog, db, scene } from './moves/scene';
import { makeSetBranch } from './routeEditScene';

const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
const { opening } = scene();
const trap = opening.hand[3].card.instanceId;

function open(book: RouteBook, id: BranchId) {
  return valueOf(openBookBranch(book, id, catalog, db.getCard));
}

// 2 手目の魔法のセットを罠のセットに直し、枝に 2 つ目の版を作る。
function correct(editor: BookEditor) {
  const edit = valueOf(startActionEdit(editor, 1, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, set,
    { source: trap, slot: 0 })));
  return open(valueOf(publishActionEdit(editor.book, preview)), editor.ref.id);
}

function workspaceWithHistory(editor: BookEditor) {
  const workspace = createBookWorkspace(editor, { cardDb: db, authored: catalog, warned: [] });
  return { ...workspace, history: { id: editor.ref.id, problem: '' } };
}

it('keeps a name the user gave after the restored revision, and the derived name otherwise', () => {
  const branch = makeSetBranch();
  const corrected = correct(branch);
  const rows = valueOf(listRevisionRows(corrected.book, corrected.ref.id));
  expect(rows.map(row => [row.name, row.description, row.isCurrent])).toEqual([
    ['版 2', '2 番目の操作を訂正', true], ['版 1', '枝を作成、操作を 2 件追加', false]]);
  const oldRevision = rows[1].revision;
  const renamed = open(valueOf(renameBookBranch(corrected.book, corrected.ref.id, '罠を先に置く')),
    corrected.ref.id);
  const restored = valueOf(restoreInBook(workspaceWithHistory(renamed), oldRevision));
  expect(getBranchName(restored.editor.book, renamed.ref.id)).toBe('罠を先に置く');
  expect(restored.history).toBeUndefined();
  expect(valueOf(listRevisionRows(restored.editor.book, renamed.ref.id))[0].description)
    .toBe('版 1 を復元');
  // 手で付けた名前が無ければ、戻した版の名前（分岐したときの名前）のまま。
  const plain = valueOf(restoreInBook(workspaceWithHistory(corrected), oldRevision));
  expect(getBranchName(plain.editor.book, corrected.ref.id)).toBe('枝');
  const head = valueOf(getBookRevision(plain.editor.book, corrected.ref.id));
  expect(head.customName).toBeUndefined();
});

it('numbers branches that share a name in the order of the book, and leaves unique names alone', () => {
  const branch = makeSetBranch();
  const { book } = branch;
  const other = { ...book.revisions[branchKey(branch.ref)],
    branch: { ...book.revisions[branchKey(branch.ref)].branch, id: 'branch:other' as BranchId } };
  const doubled: RouteBook = { ...book, heads: { ...book.heads, 'branch:other': other.branch.revision },
    revisions: { ...book.revisions, [branchKey(other.branch)]: other } };
  expect([...listBranchNames(doubled).values()]).toEqual(['無誘発ルート', '枝（1 本目）', '枝（2 本目）']);
  expect(listBranchTree(doubled).flatMap(node => node.children.map(child => child.ownName)))
    .toEqual(['枝', '枝']);
  expect([...listBranchNames(book).values()]).toEqual(['無誘発ルート', '枝']);
});

it('treats a branch as needing review when an ancestor lost its fork point', () => {
  const branch = makeSetBranch();
  const { book } = branch;
  const childKey = branchKey(branch.ref);
  const child = book.revisions[childKey];
  const grandchild = { ...child, parent: branch.ref,
    branch: { ...child.branch, id: 'branch:grandchild' as BranchId } };
  const withGrandchild: RouteBook = { ...book,
    heads: { ...book.heads, 'branch:grandchild': grandchild.branch.revision },
    revisions: { ...book.revisions, [branchKey(grandchild.branch)]: grandchild } };
  expect(hasInheritedForkReview(withGrandchild, 'branch:grandchild' as BranchId)).toBe(false);
  const marked = { ...withGrandchild, forkReviews: { [childKey]: branch.ref } };
  expect(hasInheritedForkReview(marked, 'branch:grandchild' as BranchId)).toBe(true);
  expect(hasInheritedForkReview(marked, branch.ref.id)).toBe(true);
  const tree = listBranchTree(marked)[0].children[0];
  expect([tree.needsReview, tree.children[0]?.needsReview]).toEqual([true, true]);
});

it('keeps the count of moves changed after a restore in the revision row', () => {
  const corrected = correct(makeSetBranch());
  const oldRevision = valueOf(listRevisionRows(corrected.book, corrected.ref.id))[1].revision;
  const restored = valueOf(restoreInBook(workspaceWithHistory(corrected), oldRevision));
  const undone = valueOf(undoBookAction(restored.editor));
  const rows = valueOf(listRevisionRows(undone.book, undone.ref.id));
  // 復元した版を一覧の呼び名で示し、復元した後に変えた操作の数も添える。
  expect(rows.map(row => row.description)).toEqual(['版 1 を復元、操作を 1 件取り消し',
    '2 番目の操作を訂正', '枝を作成、操作を 2 件追加']);
});
