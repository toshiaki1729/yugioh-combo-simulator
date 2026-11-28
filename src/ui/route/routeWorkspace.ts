import { assembleCatalog } from '../../catalog/assembleCatalog';
import type { Catalog, DecodeResult } from '../../core';
import {
  readMoveDraft, recordLanding, startRouteSession, undoPlayerAction, type RouteSession,
} from '../../moves';
import type { CardDb } from '../cards/useCardDb';
import type { MadeOpening } from '../opening/openingWorkspace';
import {
  advanceForm, backForm, idleForm, selectInForm, startEntry, type MoveEntry, type MoveForm,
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
}

/** 展開の入力欄から受け付ける操作。 */
export type RouteAction =
  | { type: 'start'; entry: MoveEntry }
  | { type: 'select'; ids: readonly string[] }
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
  return { ...base, session: started.value, startProblem: '' };
}

/** 手順を 1 つ以上記録しているか。初手の作り直しと「使わない」の切り替えを制限する。 */
export function hasRouteMoves(route: RouteWorkspace | undefined) {
  return (route?.session?.actions.length ?? 0) > 0;
}

function announce(route: RouteWorkspace, changes: Partial<RouteWorkspace>,
  focus: RouteFocus | undefined, notice = ''): RouteWorkspace {
  return { ...route, landingProblem: '', ...changes, notice, focus, serial: route.serial + 1 };
}

function handleAdvance(route: RouteWorkspace, session: RouteSession): RouteWorkspace {
  const form = advanceForm(session, route.form);
  if (form.stage !== 'idle' && form.problem) return { ...route, form };
  return announce(route, { form }, 'step');
}

function handleBack(route: RouteWorkspace): RouteWorkspace {
  const form = backForm(route.form);
  return announce(route, { form }, form.stage === 'idle' ? 'actions' : 'step');
}

function handleCommit(route: RouteWorkspace, session: RouteSession): RouteWorkspace {
  const { form } = route;
  if (form.stage !== 'draft') return route;
  const read = readMoveDraft(session, form.draft);
  if (read.kind !== 'complete' || read.result.kind !== 'procedure') return route;
  return announce(route, { session: read.result.session, form: idleForm }, 'actions',
    messages.recorded);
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
  switch (action.type) {
    case 'start': return announce(route, { form: startEntry(action.entry) }, 'step');
    case 'select': return { ...route, form: selectInForm(route.form, action.ids) };
    case 'next': return handleAdvance(route, session);
    case 'back': return handleBack(route);
    case 'cancel': return announce(route, { form: idleForm }, 'actions');
    case 'commit': return handleCommit(route, session);
    case 'undo': return handleUndo(route, session);
    case 'recordLanding': return handleLanding(route, session);
  }
}
