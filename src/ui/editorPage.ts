import { createInitialState, decodeBranchId, type DecodeResult, type Diagnostic } from '../core';
import {
  addLibraryRoute, createLibraryDeck, openSavedBranch, readLibrary, updateLibraryBook,
  updateLibraryDeck, type Library, type LibraryRoute, type LibrarySelection, type StoreSnapshot,
} from '../library';
import { resolveSelection } from '../library/selection';
import { BASELINE_BRANCH_ID, refuseDamagedRoute } from '../moves';
import type { CardDb } from './cards/useCardDb';
import { createWorkspaceState, type DeckWorkspaceState } from './deck/deckWorkspaceState';
import { getDeckWarnings, type WarningWorkspace } from './deck/warningWorkspace';
import { initialOpeningWorkspace } from './opening/openingWorkspace';
import { adopt } from './route/bookActions';
import { createBookWorkspace } from './route/bookWorkspace';
import { idleForm } from './route/moveFormState';
import type { RouteWorkspace } from './route/routeWorkspace';
import { editorMessages as words } from './editorMessages';

/** 編集中の画面と、その画面を作った正本。読み取り専用なら編集用の盤面は作らない。 */
export interface EditorPage {
  library: Library;
  selection: LibrarySelection;
  state?: DeckWorkspaceState;
  selected?: LibraryRoute;
  problems: readonly Diagnostic[];
  selectionProblem?: Diagnostic;
}

/** デッキごとの警戒設定と、全デッキに共通の環境を一緒に渡す。 */
export function getWarningWorkspace(library: Library): WarningWorkspace {
  const decks = Object.fromEntries(library.decks.map(row => [row.draft.deckId, row.warnings]));
  return { environments: library.environments, decks };
}

function resumeRoute(route: LibraryRoute, branchId: string | null, cardDb: CardDb,
  library: Library): RouteWorkspace {
  const decoded = decodeBranchId(branchId);
  const id = decoded.ok ? decoded.value : BASELINE_BRANCH_ID;
  const opened = openSavedBranch(route, id, cardDb.getCard);
  const base = { form: idleForm, notice: '', landingProblem: '', focus: undefined, serial: 0 };
  if (!opened.ok) return { ...base, session: undefined, startProblem: opened.diagnostic.reason };
  const warned = getDeckWarnings(getWarningWorkspace(library), route.book.deck.deckId);
  const sources = { cardDb, authored: route.catalog, warned };
  return { ...base, startProblem: '', session: opened.value.session,
    book: createBookWorkspace(opened.value, sources), searchCards: cardDb.search };
}

/** 初手とデッキの固定版から最初の盤面を作り、指定された枝を再生する。 */
export function selectEditorPage(library: Library, selection: LibrarySelection,
  problems: readonly Diagnostic[], cardDb?: CardDb): EditorPage {
  const { deckId, routeId, branchId } = selection;
  const deck = library.decks.find(row => row.draft.deckId === deckId);
  const page = { library, selection, problems };
  if (!deck) return page;
  const selected = library.routes.find(row =>
    row.id === routeId && row.book.deck.deckId === deckId);
  const state = { draft: deck.draft, announcement: '', opening: initialOpeningWorkspace,
    route: undefined };
  if (!selected) return { ...page, state };
  const { opening, deck: pinned } = selected.book;
  const made = { opening, deck: pinned, state: createInitialState(opening) };
  const route = !selected.book.damage && cardDb
    ? resumeRoute(selected, branchId, cardDb, library) : undefined;
  return { ...page, selected, state: { ...state, opening: { ...state.opening, made }, route } };
}

/** 保存先を読めた後、空のライブラリにだけ最初の下書きを用意する。 */
export function restoreEditorPage(snapshot: StoreSnapshot, createDeckId: () => string,
  cardDb?: CardDb): EditorPage {
  const { records } = snapshot;
  const library = readLibrary(records);
  const checked = resolveSelection(library, snapshot.selection);
  const selectionProblem = checked.selectionProblem ?? snapshot.selectionProblem;
  if (!library.decks.length && !library.problems.length) {
    const state = createWorkspaceState(createDeckId());
    const created = createLibraryDeck(library, state.draft, words.deck);
    if (created.ok) return { state, library: created.value, problems: [], selectionProblem,
      selection: { deckId: state.draft.deckId, routeId: null, branchId: null } };
  }
  const { selection } = checked;
  const deckId = selectionProblem ? selection.deckId
    : selection.deckId ?? library.decks[0]?.draft.deckId ?? null;
  const page = selectEditorPage({ ...library, originals: records }, { ...selection, deckId },
    library.problems, cardDb);
  return { ...page, selectionProblem };
}

/** 画面だけの入力、初手作成、使用の切り替え、枝の切り替え、正本の更新を分ける。 */
export function changeEditorPage(page: EditorPage, state: DeckWorkspaceState,
  cardDb?: CardDb): DecodeResult<EditorPage> {
  const { library, selection, selected } = page;
  if (state.draft !== page.state?.draft) {
    const updated = updateLibraryDeck(library, state.draft);
    if (!updated.ok) return updated;
    return { ok: true, value: { ...page, state, library: updated.value } };
  }
  const workspace = state.route?.book;
  if (!workspace) return { ok: true, value: { ...page, state } };
  const { book, ref, session } = workspace.editor;
  const branchId = workspace.view?.id ?? ref.id;
  const next = { ...page, state, selection: { ...selection, branchId } };
  if (book === selected?.book) return { ok: true, value: next };
  const changedOpening = state.opening.made !== page.state.opening.made;
  const catalog = session.catalog;
  if (changedOpening && selected?.book.opening.id !== book.opening.id) {
    const id = book.opening.id;
    const title = words.routeName(library.routes.length + 1);
    const route = { id, title, book, catalog };
    const added = addLibraryRoute(library, route);
    if (!added.ok) return added;
    return { ok: true, value: { ...next, library: added.value, selected: route,
      selection: { ...next.selection, routeId: id } } };
  }
  if (!selected || selected.id !== selection.routeId) {
    return { ok: false, diagnostic: { code: 'stale-route', path: [], reason: words.stale } };
  }
  const refusal = refuseDamagedRoute(selected.book);
  if (refusal) return refusal;
  const updated = updateLibraryBook(library, selected, book, catalog,
    changedOpening ? 'toggle' : 'edit');
  if (!updated.ok) return updated;
  const saved = updated.value.routes.find(row => row.id === selected.id)!;
  if (changedOpening && cardDb) {
    state = { ...state, route: resumeRoute(saved, branchId, cardDb, updated.value) };
  } else if (saved.book !== book && state.route) {
    const opened = openSavedBranch(saved, branchId, workspace.sources.cardDb.getCard);
    if (!opened.ok) return opened;
    const restored = createBookWorkspace(opened.value, workspace.sources);
    state = { ...state, route: { ...state.route, ...adopt(restored) } };
  }
  return { ok: true, value: { ...next, state, library: updated.value, selected: saved } };
}
