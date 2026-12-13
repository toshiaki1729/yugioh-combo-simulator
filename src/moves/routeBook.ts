import {
  branchKey, decodeExecutableNode, matchesRecord, refuseRecord,
  type Branch, type BranchId, type Catalog, type DeckVersion,
  type DecodeResult, type Diagnostic, type Evidence, type HistoricalView, type HistoryNode,
  type Landing, type NodeId, type Opening,
} from '../core';
import { startRouteSession, type RouteSession } from './routeSession';
import { forkMessages } from './forkMessages';
import { refuseMove } from './moveMessages';
import type { ActionEditRecord } from './actionEdit';
import type { BaselineReference } from '../core';
import type { LandingFacts } from './landingRecord';
import type { RouteGoals } from './routeGoals';

/** 基準の枝は最初の操作を入力する前から選択できる。 */
export const BASELINE_BRANCH_ID: BranchId = 'branch:baseline';

/** 版は枝の ID と組にして参照する。 */
export const INITIAL_BRANCH_REVISION = '1';

/** 枝の識別子と利用者に見せる版。 */
export type BookBranchRef = Pick<Branch, 'id' | 'revision'>;

/** 現行版を作った操作。訂正の位置は当時の枝の操作一覧の添字。 */
export type BookRevisionChange =
  | { kind: 'create' | 'fork' | 'continue' | 'undo' | 'revision' | 'repair' }
  | { kind: 'replace' | 'insertBefore'; actionIndex: number }
  | { kind: 'restore'; source: BookBranchRef };

/** 手順のない初手だけの版も含む。親は分岐元を選んだときの版を指す。 */
export interface BookRevision {
  readonly createdAt: number;
  readonly baseActionCount?: number;
  readonly change: BookRevisionChange;
  readonly branch: Omit<Branch, 'tip'> & { tip: NodeId | null };
  readonly parent: BookBranchRef | null;
  readonly derivedName?: string;
  readonly customName?: string;
  readonly actions: readonly (readonly NodeId[])[];
  readonly landing?: Landing;
  readonly landingFacts?: LandingFacts;
  readonly stopped?: { baseline?: BaselineReference; parent?: BaselineReference };
  readonly markedCard?: number;
  readonly edit?: ActionEditRecord;
  /** 実行部が読めなくても、共有盤面の未確認条件と各枝の注記を区別できるようにする。 */
  readonly pathConditions?: readonly string[];
}

/** 初手を共有する全枝の正本。盤面や関数は編集時だけ再構成する。 */
export interface RouteBook {
  readonly deck: DeckVersion;
  readonly opening: Opening;
  readonly evidence: readonly Evidence[];
  readonly counter: string;
  readonly saveRevision: string;
  readonly forkReviews?: Readonly<Record<string, BookBranchRef>>;
  readonly heads: Readonly<Record<BranchId, string>>;
  readonly revisions: Readonly<Record<string, BookRevision>>;
  readonly nodes: Readonly<Record<NodeId, HistoryNode>>;
  readonly goals: RouteGoals;
  /** 読めない記録のあるルートだけで、再生用の断片と編集の制限を引き継ぐ。 */
  readonly damage?: {
    baseline: BaselineReference | null;
    hasMissingBranchHeads: boolean;
    held: ReadonlyMap<NodeId, Diagnostic>;
    blocked: ReadonlyMap<string, Diagnostic>;
    partialNodes: readonly (Partial<HistoryNode> & { id: NodeId })[];
  };
}

/** 保存した両方の記録がそろわなくても、読める側だけを参照する。 */
export function getBookNode(book: Pick<RouteBook, 'nodes' | 'damage'>, id: NodeId):
  Partial<HistoryNode> | undefined {
  return book.nodes[id] ?? book.damage?.partialNodes.find(row => row.id === id);
}

/** 読み取れない記録があるルートの編集を止める。 */
export function refuseDamagedRoute(book: RouteBook) {
  if (book.damage) return refuseMove('route-edit-unavailable', ['revisions']);
}

/** 読めない表示用記録を、操作とその中の手順に対応付ける。 */
export interface BookActionViewProblem {
  actionIndex: number;
  nodeIndex: number;
  nodeId: NodeId;
  diagnostic: Diagnostic;
}

/** 現在の正本と、その一つの枝を入力するための一時的な盤面。 */
export interface BookEditor {
  readonly book: RouteBook;
  readonly ref: BookBranchRef;
  readonly session: RouteSession;
  readonly forkReview?: BookBranchRef;
  readonly repair?: {
    firstActionIndex: number;
    suffix: readonly (readonly HistoricalView[])[];
    suffixProblems: readonly BookActionViewProblem[];
    label: string;
    forkProblem?: Diagnostic;
    diagnostic?: Diagnostic;
  };
}

/** 保存した全版の前提から、再生用のカタログに足すカードを重複なく集める。 */
export function listBookIntroducedCardIds(book: {
  nodes: Readonly<Record<NodeId, Partial<HistoryNode>>>;
}): number[] {
  const ids = new Set<number>();
  for (const record of Object.values(book.nodes)) {
    const decoded = decodeExecutableNode(record?.executable);
    if (!decoded.ok) continue;
    for (const premise of decoded.value.premises) {
      if (premise.kind === 'assumeDeckIdentity') ids.add(premise.konamiId);
    }
    const cards = decoded.value.premises.flatMap(row => row.kind === 'introduce' ? row.cards : []);
    for (const { identity } of cards) {
      if (identity.kind === 'known') ids.add(identity.konamiId);
    }
  }
  return [...ids];
}

/** 構築版と初手を照合し、先端を持たない無誘発ルートを用意する。 */
export function createRouteBook(deck: DeckVersion, opening: Opening, catalog: Catalog):
  DecodeResult<RouteBook> {
  const start = startRouteSession(deck, opening, catalog, () => undefined);
  if (!start.ok) return start;
  const id = BASELINE_BRANCH_ID, revision = INITIAL_BRANCH_REVISION;
  const branch = { id, revision, tip: null, context: deck.context, openingId: opening.id,
    memo: [], criticalWindows: [], fork: null };
  return { ok: true, value: { deck, opening, evidence: catalog.evidence,
    counter: start.value.counter.toString(), saveRevision: '0', heads: { [id]: revision },
    revisions: { [branchKey(branch)]: { branch, parent: null, actions: [],
      createdAt: Date.now(), change: { kind: 'create' } } },
    nodes: {}, goals: { head: null, history: [] } } };
}

/** 現行の枝は ID で、保持した過去の版は枝と版の組で読む。 */
export function getBookRevision(book: RouteBook, target: BranchId | BookBranchRef):
  DecodeResult<BookRevision> {
  const ref = typeof target === 'string' ? { id: target, revision: book.heads[target] } : target;
  const key = branchKey(ref);
  const value = book.revisions[key];
  return value ? { ok: true, value } : refuseRecord('missing-entry', ['revisions'], key);
}

/** 先端と操作ごとのノード列が一致する版は、同じ経路の注記を参照できる。 */
export function matchesBookPath(row: BookRevision, tip: NodeId | null,
  actions: BookRevision['actions']) {
  return row.branch.tip === tip && matchesRecord(row.actions, actions);
}

/** 復元元と分岐元の版をたどり、祖先から引き継いだ要確認の印も返す。 */
export function getBookForkReview(book: RouteBook, target: BranchId | BookBranchRef) {
  const found = getBookRevision(book, target);
  if (!found.ok || !book.forkReviews) return;
  let current: BookRevision | undefined = found.value;
  const visited = new Set<string>();
  while (current && !visited.has(branchKey(current.branch))) {
    const key = branchKey(current.branch);
    visited.add(key);
    const mark = book.forkReviews[key];
    if (mark) return mark;
    if (current.change.kind === 'restore') {
      current = book.revisions[branchKey(current.change.source)];
      continue;
    }
    const { id, previousRevision }: BookRevision['branch'] = current.branch;
    const previous: BookRevision | undefined = previousRevision
      ? book.revisions[branchKey({ id, revision: previousRevision })] : undefined;
    if (previous && matchesRecord(previous.parent, current.parent)
      && matchesRecord(previous.branch.fork, current.branch.fork)) current = previous;
    else current = current.parent ? book.revisions[branchKey(current.parent)] : undefined;
  }
}

/** 手入力の枝名を優先し、未入力なら分岐時の名前を返す。 */
export function getBookBranchName(value: BookRevision) {
  return value.customName ?? value.derivedName
    ?? (value.branch.id === BASELINE_BRANCH_ID ? forkMessages.baseline : forkMessages.branch);
}

/** 空の名前に戻したときも、元の分岐名はそのまま使える。 */
export function renameBookBranch(book: RouteBook, id: BranchId, name: string) {
  const refused = refuseDamagedRoute(book);
  if (refused) return refused;
  const found = getBookRevision(book, id);
  if (!found.ok) return found;
  const { customName, ...revision } = found.value;
  const value = name.trim() ? { ...revision, customName: name.trim() } : revision;
  return { ok: true, value: writeBookHead(book, value, BigInt(book.counter)) } as const;
}

/** ノード、現行版の参照、採番位置を一緒に差し替える。 */
export function writeBookHead(book: RouteBook, value: Omit<BookRevision, 'createdAt'>,
  counter: bigint, nodes = book.nodes, initialActionCount = value.actions.length): RouteBook {
  if (book.damage) return book;
  const { id, revision } = value.branch;
  const key = branchKey(value.branch);
  const prior = book.revisions[key];
  const createdAt = prior?.createdAt ?? Date.now();
  const baseActionCount = prior?.baseActionCount
    ?? (value.change.kind === 'create' ? 0 : initialActionCount);
  return { ...book, counter: counter.toString(), nodes,
    saveRevision: (BigInt(book.saveRevision) + 1n).toString(),
    heads: { ...book.heads, [id]: revision },
    revisions: { ...book.revisions, [key]: { ...value, createdAt, baseActionCount } } };
}

/** 訂正の前に現行版を固定し、同じ経路を指す新しい版を編集対象にする。 */
export function addBookRevision(book: RouteBook, id: BranchId): DecodeResult<RouteBook> {
  const refused = refuseDamagedRoute(book);
  if (refused) return refused;
  const found = getBookRevision(book, id);
  if (!found.ok) return found;
  const counter = BigInt(book.counter) + 1n;
  const { branch, edit, ...previous } = found.value;
  const next = { ...branch, previousRevision: branch.revision, revision: `revision-${counter}` };
  return { ok: true, value: writeBookHead(book, { ...previous, branch: next,
    change: { kind: 'revision' } }, counter) };
}
