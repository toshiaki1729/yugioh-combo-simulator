import type { BranchId, Catalog, DecodeResult } from '../../core';
import { commitMoveDraft, recordLanding, undoPlayerAction, type NameSearch, type RouteSession }
  from '../../moves';
import type { CardDb } from '../cards/useCardDb';
import { reduceGoalAction, type GoalAction } from '../goals/goalActions';
import type { MadeOpening } from '../opening/openingWorkspace';
import {
  announce, cancelFork, commitInBook, recordLandingInRoute, reduceBookAction, undoInRoute,
  type BookAction,
} from './bookActions';
import {
  startBookWorkspace, type BookWorkspace,
} from './bookWorkspace';
import { describeDraftReason } from './candidateRows';
import type { InputField } from './draftAnswers';
import { continuationKey, continueInForm } from './draftContinuation';
import { hasBookActions, hasEarlierRevisionActions } from './moveLock';
import { cancelEdit, commitEdit, reduceEditAction, type EditAction } from './editActions';
import { reduceDecisionAction, type DecisionAction } from './decisionActions';
import {
  advanceForm, backForm, chooseNameInForm, continueResolution, filterInForm, idleForm,
  inputInForm, searchInForm, selectInForm, startEntry, type DraftContext, type MoveEntry,
  type MoveForm,
} from './moveFormState';
import { routeScreenMessages as messages } from './routeScreenMessages';

/**
 * 操作の後にフォーカスを移す先。branch は開いた枝の見出し、tree は枝の一覧の見出し、element は
 * focusKey を持つ操作（押した「相手の手札誘発を受ける枝を作る」など）。
 */
export type RouteFocus = 'actions' | 'step' | 'moves' | 'landing' | 'branch' | 'tree' | 'element';

/** 一つの初手から入力する展開と、その入力欄・直前の結果。 */
export interface RouteWorkspace {
  /** 開いている枝の盤面。枝を持つ展開では book.editor.session と同じもの。 */
  readonly session: RouteSession | undefined;
  /** 展開を始められなかった理由。 */
  readonly startProblem: string;
  readonly form: MoveForm;
  /** 読み上げる status に出す直前の操作の結果。 */
  readonly notice: string;
  /** 着地点を記録できなかった理由。 */
  readonly landingProblem: string;
  readonly focus: RouteFocus | undefined;
  /** 同じ文の結果やフォーカスの移動も、操作のたびに区別する。 */
  readonly serial: number;
  /** 名前で探す問いに使うカードデータの検索。カードデータを読み込めたときだけある。 */
  readonly searchCards?: NameSearch;
  /** すべての枝の正本。無ければ session の 1 本だけを入力する（画面の部品のテスト）。 */
  readonly book?: BookWorkspace;
  /** focus が element のとき、移す先の data-focus-key。 */
  readonly focusKey?: string;
  /** まだ記録していない妨害の内訳。枝ごとに持ち、ほかの枝を開いても消さない。 */
  readonly noteDrafts?: Readonly<Partial<Record<BranchId, string>>>;
}

/** 展開の入力欄から受け付ける操作。 */
export type RouteAction =
  | { type: 'start'; entry: MoveEntry }
  | { type: 'select'; ids: readonly string[] } | { type: 'search'; text: string }
  | { type: 'filter'; text: string }
  | { type: 'input'; field: InputField; value: string }
  /** 1 つの答えを選んで、そのまま次へ進む（「操作の入力を終える」など）。 */
  | { type: 'choose'; id: string }
  /** カード検索の結果から 1 枚を選んで、そのまま次へ進む。 */
  | { type: 'chooseName'; konamiId: number; name: string }
  | { type: 'next' } | { type: 'back' } | { type: 'cancel' } | { type: 'commit' }
  | { type: 'undo' } | { type: 'recordLanding' }
  /** 止めた下書きを、下書きが返した続け方（「その他」の 1 枚の仮定など）で続ける。 */
  | { type: 'continueDraft'; id: string }
  | BookAction | EditAction | GoalAction | DecisionAction;

const emptyCatalog: Catalog = { cards: [], evidence: [] };

/**
 * 初手を作ったデッキの版のカード（メイン・EX・サイド）と警戒する誘発から定義を集め、無誘発ルート
 * だけの正本を始める。
 */
export function createRouteWorkspace(made: MadeOpening, cardDb: CardDb | undefined,
  authored: DecodeResult<Catalog>, warned: readonly number[] = []): RouteWorkspace {
  const base = { form: idleForm, notice: '', landingProblem: '', focus: undefined, serial: 0 };
  if (!cardDb) return { ...base, session: undefined, startProblem: messages.needsCardData };
  const definitions = authored.ok ? authored.value : emptyCatalog;
  const started = startBookWorkspace(made, { cardDb, authored: definitions, warned });
  if (!started.ok) return { ...base, session: undefined, startProblem: started.diagnostic.reason };
  return { ...base, session: started.value.editor.session, startProblem: '',
    searchCards: cardDb.search, book: started.value };
}

/** どれかの枝に手順を 1 つ以上記録しているか。初手の作り直しと「使わない」の切り替えを制限する。 */
export function hasRouteMoves(route: RouteWorkspace | undefined) {
  if (route?.book) return hasBookActions(route.book.editor.book);
  return (route?.session?.actions.length ?? 0) > 0;
}

/**
 * 訂正・挿入・戻す・修復で置き換えた前の版に手順が残っているか。あれば今の版の手順をすべて取り消しても
 * 「使わない」を切り替えられないため、その説明に使う。妨害の内訳・印・停止だけを足した版は数えないため、
 * そのときはふつうの説明（すべての手順を取り消すと切り替えられる）になる。
 */
export function hasEarlierRevisionMoves(route: RouteWorkspace | undefined) {
  const book = route?.book?.editor.book;
  return book !== undefined && hasEarlierRevisionActions(book);
}

/** 下書きを読む盤面。分岐の下書きの間は分岐する時点の、訂正の間は訂正位置の仮の盤面。 */
export function getDraftSession(route: RouteWorkspace) {
  return route.book?.fork?.editor.session ?? route.book?.edit?.edit.session ?? route.session;
}

function readContext(route: RouteWorkspace, session: RouteSession): DraftContext {
  return { session, searchCards: route.searchCards };
}

function handleAdvance(route: RouteWorkspace, context: DraftContext,
  current = route.form): RouteWorkspace {
  const form = advanceForm(context, current);
  return announceForm(route, form);
}

// 止めた理由に続け方が付いていれば、その最初のボタンへフォーカスを移す。
function announceForm(route: RouteWorkspace, form: MoveForm): RouteWorkspace {
  if (form.stage === 'draft' && form.problem && form.continuation) {
    return announce(route, { form, focusKey: continuationKey }, 'element');
  }
  if (form.stage !== 'idle' && form.problem) return { ...route, form };
  return announce(route, { form }, 'step');
}

// 分岐の下書きを最初の問いより前へ戻すと、分岐をやめたのと同じにする。別の操作で分岐するときは、
// 操作を選ぶボタンへ戻る（分岐をやめるのは「やめる」）。
function handleBack(route: RouteWorkspace, context: DraftContext): RouteWorkspace {
  const form = backForm(context, route.form);
  const fork = route.book?.fork;
  if (form.stage === 'idle' && fork && !fork.decision) return cancelFork(route, route.book!);
  return announce(route, { form }, form.stage === 'idle' ? 'actions' : 'step');
}

function handleCancel(route: RouteWorkspace): RouteWorkspace {
  if (route.book?.fork) return cancelFork(route, route.book);
  if (route.book?.edit) return cancelEdit(route, route.book);
  return announce(route, { form: idleForm }, 'actions');
}

// 解決はリンクごとに記録し、残ったリンクがあれば続けてその解決を尋ねる。
function handleCommit(route: RouteWorkspace, session: RouteSession): RouteWorkspace {
  const { form } = route;
  if (form.stage !== 'draft') return route;
  if (route.book?.edit) return commitEdit(route, route.book, form);
  if (route.book) return commitInBook(route, route.book, form);
  const result = commitMoveDraft(session, form.draft, route.searchCards);
  if (result.kind === 'refusal') {
    return { ...route, form: { ...form, problem: describeDraftReason(result.diagnostic) } };
  }
  if (result.kind !== 'complete') return route;
  const next = form.entry === 'resolution'
    ? continueResolution(readContext(route, result.session)) : idleForm;
  return announce(route, { session: result.session, form: next },
    next.stage === 'idle' ? 'actions' : 'step', messages.recorded);
}

function handleUndo(route: RouteWorkspace, session: RouteSession): RouteWorkspace {
  if (route.book) return undoInRoute(route, route.book);
  if (!session.actions.length) return route;
  return announce(route, { session: undoPlayerAction(session), form: idleForm }, 'moves',
    messages.undone);
}

function handleLanding(route: RouteWorkspace, session: RouteSession): RouteWorkspace {
  if (route.book) return recordLandingInRoute(route, route.book);
  const result = recordLanding(session);
  if (!result.ok) return { ...route, landingProblem: result.diagnostic.reason };
  return announce(route, { session: result.value }, 'landing', messages.landingRecorded);
}

/** 操作ごとの処理に振り分ける。展開を始められなかったときは何も変えない。 */
export function reduceRoute(route: RouteWorkspace, action: RouteAction): RouteWorkspace {
  const { session } = route;
  if (!session) return route;
  const context = readContext(route, getDraftSession(route) ?? session);
  switch (action.type) {
    case 'start': return announce(route, { form: startEntry(context, action.entry) }, 'step');
    case 'select': return { ...route, form: selectInForm(route.form, action.ids) };
    case 'search': return { ...route, form: searchInForm(route.form, action.text) };
    case 'filter': return { ...route, form: filterInForm(route.form, action.text) };
    case 'input':
      return { ...route, form: inputInForm(route.form, action.field, action.value) };
    case 'choose': return handleAdvance(route, context, selectInForm(route.form, [action.id]));
    case 'chooseName': return handleAdvance(route, context,
      chooseNameInForm(route.form, action.konamiId, action.name));
    case 'next': return handleAdvance(route, context);
    case 'back': return handleBack(route, context);
    case 'cancel': return handleCancel(route);
    case 'commit': return handleCommit(route, session);
    case 'undo': return handleUndo(route, session);
    case 'recordLanding': return handleLanding(route, session);
    case 'continueDraft': return announceForm(route, continueInForm(context, route.form,
      action.id));
    case 'editAction': case 'showHistory': case 'hideHistory': case 'viewRevision':
    case 'restoreRevision':
      return reduceEditAction(route, action);
    case 'editGoals': case 'renameTier': case 'annotate': case 'draftBreakdown':
      return reduceGoalAction(route, action);
    case 'decisionFork': case 'orderFork': case 'moveTrigger': case 'commitOrder':
    case 'cancelOrder':
      return reduceDecisionAction(route, action);
    default: return reduceBookAction(route, action);
  }
}
