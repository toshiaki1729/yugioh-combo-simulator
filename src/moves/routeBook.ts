import {
  branchKey, decodeExecutableNode, matchesRecord, refuseRecord,
  type Branch, type BranchId, type Catalog, type DeckVersion,
  type DecodeResult, type Evidence, type HistoryNode, type Landing, type NodeId, type Opening,
} from '../core';
import { startRouteSession, type RouteSession } from './routeSession';
import { forkMessages } from './forkMessages';
import type { ActionEditRecord } from './actionEdit';

/** 基準の枝は最初の操作を入力する前から選択できる。 */
export const BASELINE_BRANCH_ID: BranchId = 'branch:baseline';

/** 版は枝の ID と組にして参照する。 */
export const INITIAL_BRANCH_REVISION = '1';

/** 枝の識別子と利用者に見せる版。 */
export type BookBranchRef = Pick<Branch, 'id' | 'revision'>;

/** 手順のない初手だけの版も含む。親は分岐元を選んだときの版を指す。 */
export interface BookRevision {
  readonly branch: Omit<Branch, 'tip'> & { tip: NodeId | null };
  readonly parent: BookBranchRef | null;
  readonly derivedName?: string;
  readonly customName?: string;
  readonly actions: readonly (readonly NodeId[])[];
  readonly landing?: Landing;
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
  readonly goals: { head: string | null; history: readonly { revision: string }[] };
}

/** 現在の正本と、その一つの枝を入力するための一時的な盤面。 */
export interface BookEditor {
  readonly book: RouteBook;
  readonly ref: BookBranchRef;
  readonly session: RouteSession;
}

/** 保存した全版の手札の前提から、再生用のカタログに足すカードを重複なく集める。 */
export function listBookIntroducedCardIds(book: RouteBook): number[] {
  const ids = new Set<number>();
  for (const record of Object.values(book.nodes)) {
    const decoded = decodeExecutableNode(record?.executable);
    if (!decoded.ok) continue;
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
    revisions: { [branchKey(branch)]: { branch, parent: null, actions: [] } },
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

/** 分岐点と親の版を引き継いだ間は、確認が必要になった訂正元を現行版からもたどれる。 */
export function getBookForkReview(book: RouteBook, target: BranchId | BookBranchRef) {
  const found = getBookRevision(book, target);
  if (!found.ok || !book.forkReviews) return;
  let current = found.value;
  const visited = new Set<string>();
  while (!visited.has(current.branch.revision)) {
    const mark = book.forkReviews[branchKey(current.branch)];
    if (mark) return mark;
    const { id, previousRevision } = current.branch;
    if (!previousRevision) return;
    visited.add(current.branch.revision);
    const previous = book.revisions[branchKey({ id, revision: previousRevision })];
    if (!previous || !matchesRecord(previous.parent, current.parent)
      || !matchesRecord(previous.branch.fork, current.branch.fork)) return;
    current = previous;
  }
}

/** 手入力の枝名を優先し、未入力なら分岐時の名前を返す。 */
export function getBookBranchName(value: BookRevision) {
  return value.customName ?? value.derivedName
    ?? (value.branch.id === BASELINE_BRANCH_ID ? forkMessages.baseline : forkMessages.branch);
}

/** 空の名前に戻したときも、元の分岐名はそのまま使える。 */
export function renameBookBranch(book: RouteBook, id: BranchId, name: string) {
  const found = getBookRevision(book, id);
  if (!found.ok) return found;
  const { customName, ...revision } = found.value;
  const value = name.trim() ? { ...revision, customName: name.trim() } : revision;
  return { ok: true, value: writeBookHead(book, value, BigInt(book.counter)) } as const;
}

/** ノード、現行版の参照、採番位置を一緒に差し替える。 */
export function writeBookHead(book: RouteBook, value: BookRevision, counter: bigint,
  nodes = book.nodes): RouteBook {
  const { id, revision } = value.branch;
  return { ...book, counter: counter.toString(), nodes,
    saveRevision: (BigInt(book.saveRevision) + 1n).toString(),
    heads: { ...book.heads, [id]: revision },
    revisions: { ...book.revisions, [branchKey(value.branch)]: value } };
}

/** 訂正の前に現行版を固定し、同じ経路を指す新しい版を編集対象にする。 */
export function addBookRevision(book: RouteBook, id: BranchId): DecodeResult<RouteBook> {
  const found = getBookRevision(book, id);
  if (!found.ok) return found;
  const counter = BigInt(book.counter) + 1n;
  const { branch, edit, ...previous } = found.value;
  const next = { ...branch, previousRevision: branch.revision, revision: `revision-${counter}` };
  return { ok: true, value: writeBookHead(book, { ...previous, branch: next }, counter) };
}
