import { assembleCatalog } from '../../catalog/assembleCatalog';
import {
  type BranchId, type Catalog, type DecodeResult, type DeckVersion, type HistoricalView,
  type NodeId,
} from '../../core';
import {
  BASELINE_BRANCH_ID, createRouteBook, deleteBookBranch, listBookIntroducedCardIds,
  listWarnedResponsePoints, openBookBranch, previewBookDeletion, recordBookLanding,
  renameBookBranch, startWindowForkDraft, undoBookAction, viewBookRevision, type BookChoicePoint,
  type BookEditor, type DecisionFork, type MoveDraft, type RouteBook, type WarnedResponsePoint,
} from '../../moves';
import type { CardDb } from '../cards/useCardDb';
import type { MadeOpening } from '../opening/openingWorkspace';
import type { EditBranchNames, StagedEdit } from './actionEditWorkspace';
import { branchScreenMessages as messages } from './branchScreenMessages';
import { listBranchChoices } from './choiceForks';
import { listDecisions, type BookDecision, type StagedOrder } from './decisionForks';

/** 枝を開くたびにカタログを組み立て直すための材料。warned は警戒する誘発の CID。 */
export interface BookSources {
  readonly cardDb: CardDb;
  readonly authored: Catalog;
  readonly warned: readonly number[];
}

/** 再生できなかった枝の、記録した表示用の手順。 */
export interface HistoricalBranch {
  readonly id: BranchId;
  readonly reason: string;
  /** 表示用の記録も読めなかったときは undefined。 */
  readonly actions: readonly (readonly HistoricalView[])[] | undefined;
}

/**
 * 分岐の下書きを入力している間だけ持つ、仮の正本と分岐の説明。decision は自分の別の操作で分岐する
 * ときの、元の操作の直前の盤面（editor の session も同じ盤面）。
 */
export interface StagedFork {
  readonly editor: BookEditor;
  readonly decision?: DecisionFork;
  /** 分岐を始めたボタンの data-focus-key。分岐をやめたら、そこへフォーカスを戻す。 */
  readonly key: string;
  /** 入力欄の上に出す、分岐する時点か選び直す選択の説明。 */
  readonly heading: string;
}

/** 一つのルートのすべての枝と、いま開いている枝。 */
export interface BookWorkspace {
  readonly editor: BookEditor;
  readonly sources: BookSources;
  readonly points: readonly WarnedResponsePoint[];
  /** 開いている枝の手ごとの、記録した選択。別の選択で分岐できない選択には理由が付く。 */
  readonly choices: ReadonlyMap<NodeId, readonly BookChoicePoint[]>;
  /** 開いている枝の操作のうち、自分の別の操作や誘発効果の発動順で分岐できるもの（操作の添字）。 */
  readonly decisions: ReadonlyMap<number, BookDecision>;
  /** 「誘発効果の発動順を変えた枝を作る」で並べ替えている間だけある。 */
  readonly order?: StagedOrder;
  /** 応答できる時点を調べられなかった理由。 */
  readonly pointsProblem: string;
  /** 再生できない枝を開いたとき、その記録。編集用の盤面（editor）は前に開いた枝のまま。 */
  readonly view?: HistoricalBranch;
  readonly fork?: StagedFork;
  readonly undoProblem: string;
  /** 分岐を始められなかったボタン（focusKey）と理由。 */
  readonly forkProblem?: { readonly key: string; readonly reason: string };
  /** 「この操作を直す」「この前に操作を入れる」の入力中だけある。 */
  readonly edit?: StagedEdit;
  /** 訂正・挿入を始められなかったボタン（focusKey）と理由。 */
  readonly editProblem?: { readonly key: string; readonly reason: string };
  /** 直前に確定した訂正・挿入で、直した枝と残した枝。次の操作で消える。 */
  readonly editResult?: EditBranchNames;
  /** 「前の版を見る」で開いた版の一覧。開いている間は、編集の欄の代わりに出す。 */
  readonly history?: RevisionPanel;
  /** 目標と比較の欄で読み上げる、直前の目標の変更の結果（serial は読み上げ直す区別）と、変えられなかった理由。 */
  readonly goalNotice?: { readonly text: string; readonly serial: number };
  readonly goalProblem?: string;
  /** 枝のメモ（妨害の内訳・停止・マスカン候補）を記録できなかった理由。 */
  readonly noteProblem?: string;
}

/** 版の一覧の状態。viewed は読むだけで表示している版、problem は戻せなかった理由。 */
export interface RevisionPanel {
  readonly id: BranchId;
  readonly viewed?: string;
  readonly problem: string;
}

/** 応答できる時点の行のボタンを見分けるキー。フォーカスを戻す先にも使う。 */
export function getPointKey(point: Pick<WarnedResponsePoint, 'nodeId' | 'windowId'>) {
  return `point:${point.nodeId}:${point.windowId}`;
}

function listDeckCardIds(deck: DeckVersion) {
  const { main, extra, side } = deck.entries;
  return [...main, ...extra, ...side]
    .flatMap(entry => ('konamiId' in entry ? [entry.konamiId] : []));
}

// 名前で探して手札に仮定したカードも、警戒する誘発も、枝を開き直せるようにカタログへ入れる。
function buildCatalog(sources: BookSources, deck: DeckVersion, book?: RouteBook) {
  const introduced = book ? listBookIntroducedCardIds(book) : [];
  const konamiIds = [...listDeckCardIds(deck), ...introduced, ...sources.warned];
  return assembleCatalog(konamiIds, sources.cardDb, sources.authored).catalog;
}

function findBaseDefinition(sources: BookSources) {
  const empty: Catalog = { cards: [], evidence: [] };
  return (konamiId: number) => assembleCatalog([konamiId], sources.cardDb, empty).catalog.cards
    .find(card => card.konamiId === konamiId);
}

/** 開いた枝を一度だけ再生し、各時点で警戒する誘発を判定し、各手の選択を並べる。 */
export function createBookWorkspace(editor: BookEditor, sources: BookSources): BookWorkspace {
  const catalog = buildCatalog(sources, editor.book.deck, editor.book);
  const read = listWarnedResponsePoints(editor.book, editor.ref, sources.warned, catalog,
    sources.cardDb.getCard);
  return { editor, sources, points: read.ok ? read.value : [],
    choices: listBranchChoices(editor, sources.cardDb.search), decisions: listDecisions(editor),
    pointsProblem: read.ok ? '' : messages.pointsProblem(read.diagnostic.reason),
    undoProblem: '' };
}

/** 作った初手から、手順のない無誘発ルートだけの正本を始める。 */
export function startBookWorkspace(made: MadeOpening, sources: BookSources):
  DecodeResult<BookWorkspace> {
  const catalog = buildCatalog(sources, made.deck);
  const created = createRouteBook(made.deck, made.opening, catalog);
  if (!created.ok) return created;
  const opened = openBookBranch(created.value, BASELINE_BRANCH_ID, catalog,
    sources.cardDb.getCard);
  if (!opened.ok) return opened;
  return { ok: true, value: createBookWorkspace(opened.value, sources) };
}

function viewHistory(book: RouteBook, id: BranchId, reason: string): HistoricalBranch {
  const viewed = viewBookRevision(book, id);
  return { id, reason, actions: viewed.ok ? viewed.value.actions : undefined };
}

/** 復元するときは、今の初手で再生できる版だけを新しい正本にする。 */
export function openEditableBranch(book: RouteBook, id: BranchId, sources: BookSources):
  DecodeResult<BookWorkspace> {
  const catalog = buildCatalog(sources, book.deck, book);
  const opened = openBookBranch(book, id, catalog, sources.cardDb.getCard);
  if (!opened.ok) return opened;
  return { ok: true, value: createBookWorkspace(opened.value, sources) };
}

/** 枝を開く。再生できなければ、記録した手順だけを表示し、編集用の盤面は変えない。 */
export function openBranchInBook(workspace: BookWorkspace, id: BranchId,
  book = workspace.editor.book): BookWorkspace {
  const opened = openEditableBranch(book, id, workspace.sources);
  if (opened.ok) return opened.value;
  const { editor } = workspace;
  return { ...workspace, editor: { ...editor, book }, fork: undefined, undoProblem: '',
    forkProblem: undefined, edit: undefined, editProblem: undefined, editResult: undefined,
    history: undefined, order: undefined, view: viewHistory(book, id, opened.diagnostic.reason) };
}

/** 枝の名前・削除・注記の後も、開いていた枝を新しい正本で開き直す。 */
export function reopenCurrent(workspace: BookWorkspace, book: RouteBook) {
  const { view, editor } = workspace;
  const reopened = openBranchInBook(workspace, editor.ref.id, book);
  if (!view || !book.heads[view.id]) return reopened;
  return { ...reopened, view: viewHistory(book, view.id, view.reason) };
}

/**
 * 警戒する誘発が変わったら、開いている枝と版のまま、応答できる時点を判定し直す。新しく警戒した
 * カードの定義も使えるように、カタログを組み直して再生する。
 */
export function rewarnInBook(workspace: BookWorkspace, warned: readonly number[]) {
  const sources = { ...workspace.sources, warned };
  return reopenCurrent({ ...workspace, sources }, workspace.editor.book);
}

/** 空の名前は分岐したときの名前に戻す。 */
export function renameInBook(workspace: BookWorkspace, id: BranchId, name: string) {
  const renamed = renameBookBranch(workspace.editor.book, id, name);
  return renamed.ok ? reopenCurrent(workspace, renamed.value) : workspace;
}

/** この枝から分かれて一緒に消える枝の数。無誘発ルートは削除できない。 */
export function countForkedBranches(book: RouteBook, id: BranchId) {
  const plan = previewBookDeletion(book, id);
  return plan.ok ? plan.value.length - 1 : undefined;
}

/** 枝と、そこから分かれた枝を消す。開いていた枝が消えたら無誘発ルートを開く。 */
export function deleteInBook(workspace: BookWorkspace, id: BranchId) {
  const { book, ref } = workspace.editor;
  const plan = previewBookDeletion(book, id);
  const deleted = deleteBookBranch(book, id);
  if (!plan.ok || !deleted.ok) return workspace;
  const shown = workspace.view?.id ?? ref.id;
  if (plan.value.includes(shown) || plan.value.includes(ref.id)) {
    return openBranchInBook(workspace, BASELINE_BRANCH_ID, deleted.value);
  }
  return reopenCurrent(workspace, deleted.value);
}

/** 応答できる時点から、相手の発動を入力する仮の枝を用意する。確定するまで正本は変えない。 */
export function startForkInBook(workspace: BookWorkspace, point: WarnedResponsePoint):
  { workspace: BookWorkspace; draft?: MoveDraft } {
  const { editor, sources } = workspace;
  const started = startWindowForkDraft(editor, point, sources.warned,
    findBaseDefinition(sources));
  if (!started.ok) {
    const forkProblem = { key: getPointKey(point), reason: started.diagnostic.reason };
    return { workspace: { ...workspace, fork: undefined, forkProblem } };
  }
  const fork = { editor: started.value.editor, key: getPointKey(point),
    heading: messages.forkPoint(point.description) };
  return { workspace: { ...workspace, fork, forkProblem: undefined, undoProblem: '' },
    draft: started.value.draft };
}

/** 最後の操作を取り消す。ほかの枝が使う操作は取り消さず、理由を返す。 */
export function undoInBook(workspace: BookWorkspace): DecodeResult<BookWorkspace> {
  const undone = undoBookAction(workspace.editor);
  if (!undone.ok) return undone;
  return { ok: true, value: createBookWorkspace(undone.value, workspace.sources) };
}

/** 開いている枝の今の盤面を着地点として記録する。 */
export function recordLandingInBook(workspace: BookWorkspace): DecodeResult<BookWorkspace> {
  const recorded = recordBookLanding(workspace.editor);
  if (!recorded.ok) return recorded;
  return { ok: true, value: createBookWorkspace(recorded.value, workspace.sources) };
}
