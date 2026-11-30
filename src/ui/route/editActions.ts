import { previewActionEdit, publishActionEdit } from '../../moves';
import { editResultKey, nameEditBranches, startEditInBook } from './actionEditWorkspace';
import { adopt, announce } from './bookActions';
import { openBranchInBook, type BookWorkspace } from './bookWorkspace';
import { describeDraftReason } from './candidateRows';
import { editScreenMessages as words, type EditKind } from './editScreenMessages';
import { idleForm, type MoveForm } from './moveFormState';
import { listRevisionRows, restoreInBook } from './revisionWorkspace';
import type { RouteWorkspace } from './routeWorkspace';

/** 操作の訂正・挿入と、版の一覧から受け付ける操作。 */
export type EditAction =
  | { type: 'editAction'; index: number; kind: EditKind }
  | { type: 'showHistory' }
  | { type: 'hideHistory' }
  | { type: 'viewRevision'; revision: string }
  | { type: 'restoreRevision'; revision: string };

/** 版の一覧の見出し・「前の版を見る」・見ている版の見出しの data-focus-key。 */
export const historyKeys = {
  panel: 'history', toggle: 'history-toggle', viewed: 'viewed-revision',
};

// 訂正の入力を始めると、訂正位置の盤面で操作を選ぶボタンへフォーカスを移す。
function handleStart(route: RouteWorkspace, book: BookWorkspace, index: number, kind: EditKind) {
  const next = startEditInBook(book, index, kind);
  if (!next.edit) return { ...route, book: next };
  return announce(route, { book: next, form: idleForm }, 'actions');
}

/** 訂正の入力をやめ、押した「この操作を直す」「この前に操作を入れる」へフォーカスを戻す。 */
export function cancelEdit(route: RouteWorkspace, book: BookWorkspace): RouteWorkspace {
  return announce(route, { form: idleForm, book: { ...book, edit: undefined },
    focusKey: book.edit?.key }, 'element');
}

/**
 * 訂正・挿入を、それを共有するすべての枝の新しい版として一度に公開する。確認の後に正本が変わって
 * いれば公開せず、理由を出す。公開した後は、開いていた枝をその今の版で開き直す。
 */
export function commitEdit(route: RouteWorkspace, book: BookWorkspace,
  form: Extract<MoveForm, { stage: 'draft' }>): RouteWorkspace {
  const staged = book.edit;
  if (!staged) return route;
  const result = previewActionEdit(staged.edit, form.draft, route.searchCards);
  if (result.kind === 'refusal') {
    return { ...route, form: { ...form, problem: describeDraftReason(result.diagnostic) } };
  }
  if (result.kind !== 'preview') return route;
  const published = publishActionEdit(book.editor.book, result.preview);
  if (!published.ok) return { ...route, form: { ...form, problem: published.diagnostic.reason } };
  const openId = book.editor.ref.id;
  const editResult = nameEditBranches(result.preview, openId);
  const next = openBranchInBook({ ...book, edit: undefined }, openId, published.value);
  return announce(route, { ...adopt({ ...next, editResult }), form: idleForm,
    focusKey: editResultKey }, 'element', words.result(result.preview.revised.length));
}

function handleRestore(route: RouteWorkspace, book: BookWorkspace, revision: string) {
  const history = book.history;
  if (!history) return route;
  const rows = listRevisionRows(book.editor.book, history.id);
  const number = rows.ok ? rows.value.find(row => row.revision === revision)?.number : undefined;
  const restored = restoreInBook(book, revision);
  if (!restored.ok) {
    return { ...route, book: { ...book, history: { ...history,
      problem: restored.diagnostic.reason } } };
  }
  return announce(route, { ...adopt(restored.value), form: idleForm }, 'branch',
    number === undefined ? '' : words.restored(number));
}

/** 訂正・挿入の開始と、版の一覧を開く・閉じる・版を見る・版に戻すを振り分ける。 */
export function reduceEditAction(route: RouteWorkspace, action: EditAction): RouteWorkspace {
  const { book } = route;
  if (!book) return route;
  switch (action.type) {
    case 'editAction': return handleStart(route, book, action.index, action.kind);
    case 'showHistory': {
      const id = book.view?.id ?? book.editor.ref.id;
      const history = { id, problem: '' };
      return announce(route, { book: { ...book, edit: undefined, fork: undefined, history },
        form: idleForm, focusKey: historyKeys.panel }, 'element');
    }
    case 'hideHistory':
      return announce(route, { book: { ...book, history: undefined },
        focusKey: historyKeys.toggle }, 'element');
    case 'viewRevision': {
      if (!book.history) return route;
      const history = { ...book.history, viewed: action.revision, problem: '' };
      return announce(route, { book: { ...book, history }, focusKey: historyKeys.viewed },
        'element');
    }
    case 'restoreRevision': return handleRestore(route, book, action.revision);
  }
}
