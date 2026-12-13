import type { BranchId, NodeId, WindowId } from '../../core';
import { commitBookDraft, commitDecisionForkDraft, type MoveDraft } from '../../moves';
import {
  createBookWorkspace, deleteInBook, openBranchInBook, recordLandingInBook, renameInBook,
  rewarnInBook, startForkInBook, undoInBook, type BookWorkspace,
} from './bookWorkspace';
import { branchScreenMessages as words } from './branchScreenMessages';
import { editScreenMessages as editWords } from './editScreenMessages';
import { describeRefusal } from './refusalReasons';
import { startChoiceForkInBook } from './choiceForks';
import { continueResolution, idleForm, startDraftEntry, type MoveForm } from './moveFormState';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteFocus, RouteWorkspace } from './routeWorkspace';

/** 枝の一覧・応答できる時点・記録した選択から受け付ける操作。 */
export type BookAction =
  | { type: 'openBranch'; id: BranchId }
  | { type: 'fork'; nodeId: NodeId; windowId: WindowId }
  | { type: 'choiceFork'; nodeId: NodeId; clauseKey: string; choiceKey: string }
  | { type: 'renameBranch'; id: BranchId; name: string }
  | { type: 'deleteBranch'; id: BranchId }
  /** デッキの警戒する誘発が変わった。開いている枝のまま、応答できる時点を判定し直す。 */
  | { type: 'setWarned'; warned: readonly number[] };

/** 結果を読み上げる文とフォーカスの移動先を、操作のたびに区別して渡す。 */
export function announce(route: RouteWorkspace, changes: Partial<RouteWorkspace>,
  focus: RouteFocus | undefined, notice = ''): RouteWorkspace {
  return { ...route, landingProblem: '', ...changes, notice, focus, serial: route.serial + 1 };
}

/** 開いた枝の盤面を、入力欄と盤面・手順の一覧が読む session にも渡す。 */
export function adopt(book: BookWorkspace): Pick<RouteWorkspace, 'book' | 'session'> {
  return { book, session: book.editor.session };
}

/** 分岐の下書きをやめ、押した分岐のボタン（相手の誘発・解決時の選択）へフォーカスを戻す。 */
export function cancelFork(route: RouteWorkspace, book: BookWorkspace): RouteWorkspace {
  const key = book.fork?.key;
  return announce(route, { form: idleForm, book: { ...book, fork: undefined }, focusKey: key },
    'element');
}

function handleFork(route: RouteWorkspace, book: BookWorkspace,
  { nodeId, windowId }: Extract<BookAction, { type: 'fork' }>): RouteWorkspace {
  const point = book.points.find(row => row.nodeId === nodeId && row.windowId === windowId);
  if (!point) return route;
  return beginFork(route, startForkInBook({ ...book, edit: undefined, order: undefined }, point));
}

// 分岐の下書きは仮の正本の盤面で読む。最初の問いより前へ戻ると、分岐をやめる。
function beginFork(route: RouteWorkspace,
  started: { workspace: BookWorkspace; draft?: MoveDraft }): RouteWorkspace {
  const staged = started.workspace.fork;
  if (!started.draft || !staged) return { ...route, form: idleForm, book: started.workspace };
  const context = { session: staged.editor.session, searchCards: route.searchCards };
  const form = startDraftEntry(context, 'activation', started.draft);
  return announce(route, { book: started.workspace, form }, 'step');
}

function handleChoiceFork(route: RouteWorkspace, book: BookWorkspace,
  { nodeId, clauseKey, choiceKey }: Extract<BookAction, { type: 'choiceFork' }>): RouteWorkspace {
  const point = book.choices.get(nodeId)?.find(row => row.clauseKey === clauseKey
    && row.choiceKey === choiceKey);
  if (!point || point.diagnostic) return route;
  return beginFork(route, startChoiceForkInBook({ ...book, edit: undefined }, point,
    route.searchCards));
}

/** 枝を開き直すと、分岐と訂正の下書きは訂正位置の盤面ごと捨てる。ふつうの下書きは同じ盤面で続けられる。 */
export function keepForm(route: RouteWorkspace, book: BookWorkspace): MoveForm {
  return book.fork || book.edit ? idleForm : route.form;
}

/** 枝の一覧と応答できる時点の操作を振り分ける。 */
export function reduceBookAction(route: RouteWorkspace, action: BookAction): RouteWorkspace {
  const { book } = route;
  if (!book) return route;
  switch (action.type) {
    case 'openBranch':
      return announce(route, { ...adopt(openBranchInBook(book, action.id)), form: idleForm },
        'branch');
    case 'fork': return handleFork(route, book, action);
    case 'choiceFork': return handleChoiceFork(route, book, action);
    case 'renameBranch':
      return announce(route, { ...adopt(renameInBook(book, action.id, action.name)),
        form: keepForm(route, book) }, undefined, words.renamed);
    case 'deleteBranch': {
      const next = deleteInBook(book, action.id);
      const isSameBranch = next.editor.ref.id === book.editor.ref.id;
      return announce(route, { ...adopt(next),
        form: isSameBranch ? keepForm(route, book) : idleForm }, 'tree', words.removed);
    }
    // デッキの欄で操作しているので、フォーカスと読み上げる結果は変えない。
    case 'setWarned':
      return { ...route, ...adopt(rewarnInBook(book, action.warned)), form: keepForm(route, book) };
  }
}

/** 開いている枝か、分岐の仮の正本に一手を記録する。分岐は相手の発動を確定した時点で作る。 */
export function commitInBook(route: RouteWorkspace, book: BookWorkspace,
  form: Extract<MoveForm, { stage: 'draft' }>): RouteWorkspace {
  const isFork = book.fork !== undefined;
  const decision = book.fork?.decision;
  const result = decision ? commitDecisionForkDraft(decision, form.draft, route.searchCards)
    : commitBookDraft(book.fork?.editor ?? book.editor, form.draft, route.searchCards);
  if (result.kind === 'refusal') {
    const session = book.fork?.editor.session ?? book.editor.session;
    return { ...route, form: { ...form, problem: describeRefusal(result.diagnostic, session) } };
  }
  if (result.kind !== 'complete') return route;
  const next = createBookWorkspace(result.editor, book.sources);
  const context = { session: next.editor.session, searchCards: route.searchCards };
  const nextForm = !isFork && form.entry === 'resolution' ? continueResolution(context) : idleForm;
  return announce(route, { ...adopt(next), form: nextForm },
    nextForm.stage === 'idle' ? 'actions' : 'step',
    isFork ? words.branchCreated : messages.recorded);
}

/** ほかの枝が使う操作は取り消さず、その理由をボタンの隣に出す。 */
export function undoInRoute(route: RouteWorkspace, book: BookWorkspace): RouteWorkspace {
  if (!book.editor.session.actions.length) return route;
  const undone = undoInBook({ ...book, fork: undefined });
  if (!undone.ok) {
    // 分岐点までが止まった枝では、上の案内と同じ抜け方（この枝の訂正か前の版）を示す。
    const isBeforeFork = undone.diagnostic.code === 'undo-at-fork'
      && book.editor.repair?.forkProblem !== undefined;
    const undoProblem = isBeforeFork ? editWords.undoBeforeFork : undone.diagnostic.reason;
    return { ...route, book: { ...book, undoProblem } };
  }
  return announce(route, { ...adopt(undone.value), form: idleForm }, 'moves', messages.undone);
}

/** 着地点を、開いている枝にだけ記録する。 */
export function recordLandingInRoute(route: RouteWorkspace, book: BookWorkspace): RouteWorkspace {
  const recorded = recordLandingInBook(book);
  if (!recorded.ok) return { ...route, landingProblem: recorded.diagnostic.reason };
  return announce(route, { ...adopt(recorded.value), form: keepForm(route, book) }, 'landing',
    messages.landingRecorded);
}
