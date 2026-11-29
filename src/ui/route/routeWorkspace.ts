import { assembleCatalog } from '../../catalog/assembleCatalog';
import type { Catalog, DecodeResult } from '../../core';
import {
  commitMoveDraft, recordLanding, startRouteSession, undoPlayerAction, type NameSearch,
  type RouteSession,
} from '../../moves';
import type { CardDb } from '../cards/useCardDb';
import type { MadeOpening } from '../opening/openingWorkspace';
import { describeDraftReason } from './candidateRows';
import type { InputField } from './draftAnswers';
import {
  advanceForm, backForm, continueResolution, filterInForm, idleForm, inputInForm, searchInForm,
  selectInForm, startEntry, type DraftContext, type MoveEntry, type MoveForm,
} from './moveFormState';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 操作の後にフォーカスを移す先。 */
export type RouteFocus = 'actions' | 'step' | 'moves' | 'landing';

/** 一つの初手から入力する展開と、その入力欄・直前の結果。 */
export interface RouteWorkspace {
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
}

/** 展開の入力欄から受け付ける操作。 */
export type RouteAction =
  | { type: 'start'; entry: MoveEntry }
  | { type: 'select'; ids: readonly string[] } | { type: 'search'; text: string }
  | { type: 'filter'; text: string }
  | { type: 'input'; field: InputField; value: string }
  /** 1 つの答えを選んで、そのまま次へ進む（「操作の入力を終える」など）。 */
  | { type: 'choose'; id: string }
  | { type: 'next' } | { type: 'back' } | { type: 'cancel' } | { type: 'commit' }
  | { type: 'undo' } | { type: 'recordLanding' };

const emptyCatalog: Catalog = { cards: [], evidence: [] };

/** 初手を作ったデッキの版のカード（メイン・EX・サイド）から定義を集め、空の展開を始める。 */
export function createRouteWorkspace(made: MadeOpening, cardDb: CardDb | undefined,
  authored: DecodeResult<Catalog>): RouteWorkspace {
  const base = { form: idleForm, notice: '', landingProblem: '', focus: undefined, serial: 0 };
  if (!cardDb) return { ...base, session: undefined, startProblem: messages.needsCardData };
  const { main, extra, side } = made.deck.entries;
  const konamiIds = [...main, ...extra, ...side]
    .flatMap(entry => ('konamiId' in entry ? [entry.konamiId] : []));
  const definitions = authored.ok ? authored.value : emptyCatalog;
  const { catalog } = assembleCatalog(konamiIds, cardDb, definitions);
  const started = startRouteSession(made.deck, made.opening, catalog, cardDb.getCard);
  if (!started.ok) return { ...base, session: undefined, startProblem: started.diagnostic.reason };
  return { ...base, session: started.value, startProblem: '', searchCards: cardDb.search };
}

/** 手順を 1 つ以上記録しているか。初手の作り直しと「使わない」の切り替えを制限する。 */
export function hasRouteMoves(route: RouteWorkspace | undefined) {
  return (route?.session?.actions.length ?? 0) > 0;
}

function announce(route: RouteWorkspace, changes: Partial<RouteWorkspace>,
  focus: RouteFocus | undefined, notice = ''): RouteWorkspace {
  return { ...route, landingProblem: '', ...changes, notice, focus, serial: route.serial + 1 };
}

function readContext(route: RouteWorkspace, session: RouteSession): DraftContext {
  return { session, searchCards: route.searchCards };
}

function handleAdvance(route: RouteWorkspace, context: DraftContext,
  current = route.form): RouteWorkspace {
  const form = advanceForm(context, current);
  if (form.stage !== 'idle' && form.problem) return { ...route, form };
  return announce(route, { form }, 'step');
}

function handleBack(route: RouteWorkspace, context: DraftContext): RouteWorkspace {
  const form = backForm(context, route.form);
  return announce(route, { form }, form.stage === 'idle' ? 'actions' : 'step');
}

// 解決はリンクごとに記録し、残ったリンクがあれば続けてその解決を尋ねる。
function handleCommit(route: RouteWorkspace, session: RouteSession): RouteWorkspace {
  const { form } = route;
  if (form.stage !== 'draft') return route;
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
  if (!session.actions.length) return route;
  return announce(route, { session: undoPlayerAction(session), form: idleForm }, 'moves',
    messages.undone);
}

function handleLanding(route: RouteWorkspace, session: RouteSession): RouteWorkspace {
  const result = recordLanding(session);
  if (!result.ok) return { ...route, landingProblem: result.diagnostic.reason };
  return announce(route, { session: result.value }, 'landing', messages.landingRecorded);
}

/** 操作ごとの処理に振り分ける。展開を始められなかったときは何も変えない。 */
export function reduceRoute(route: RouteWorkspace, action: RouteAction): RouteWorkspace {
  const { session } = route;
  if (!session) return route;
  const context = readContext(route, session);
  switch (action.type) {
    case 'start': return announce(route, { form: startEntry(context, action.entry) }, 'step');
    case 'select': return { ...route, form: selectInForm(route.form, action.ids) };
    case 'search': return { ...route, form: searchInForm(route.form, action.text) };
    case 'filter': return { ...route, form: filterInForm(route.form, action.text) };
    case 'input':
      return { ...route, form: inputInForm(route.form, action.field, action.value) };
    case 'choose': return handleAdvance(route, context, selectInForm(route.form, [action.id]));
    case 'next': return handleAdvance(route, context);
    case 'back': return handleBack(route, context);
    case 'cancel': return announce(route, { form: idleForm }, 'actions');
    case 'commit': return handleCommit(route, session);
    case 'undo': return handleUndo(route, session);
    case 'recordLanding': return handleLanding(route, session);
  }
}
