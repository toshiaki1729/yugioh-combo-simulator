import {
  branchKey, decodeExecutableNode, getMoveLabels, getProcessingLabels, type BranchId,
} from '../../core';
import {
  BASELINE_BRANCH_ID, getBookBranchName, getBookForkReview, readBookOutcome, type BookBranchRef,
  type BookRevision, type RouteBook,
} from '../../moves';
import type { BranchStatus } from './branchScreenMessages';
import { editScreenMessages } from './editScreenMessages';

/** 枝の一覧の 1 行と、その枝から分かれた枝。 */
export interface BranchTreeNode {
  readonly id: BranchId;
  /** 画面に出す名前。同じ名前の枝には作った順の番号を添える。 */
  readonly name: string;
  /** 名前を変える欄の最初の値（番号を添えない名前）。 */
  readonly ownName: string;
  readonly status: BranchStatus;
  /** 訂正で止まった手があるか、分岐元を直して分かれた時点がなくなった枝か。 */
  readonly needsReview: boolean;
  /** この枝の経路の手が置いた仮定（「仮定:「その他」の 1 枚が…」）。 */
  readonly assumptions: readonly string[];
  /** 着地点が届いた目標の段階の文。目標が無いか、着地点が無ければ undefined。 */
  readonly goal?: string;
  /** 「マスカン候補」の印を付けた枝か。 */
  readonly isMarked: boolean;
  readonly children: readonly BranchTreeNode[];
}

function readHead(book: RouteBook, id: BranchId): BookRevision | undefined {
  return book.revisions[branchKey({ id, revision: book.heads[id] })];
}

/**
 * 今の版の枝の、画面に出す名前。派生した名前は同じ時点・同じ誘発の応手で重なるため、同じ名前が
 * 2 本以上あれば、正本に作った順で「（2 本目）」のように番号を添える。
 */
export function listBranchNames(book: RouteBook): ReadonlyMap<BranchId, string> {
  const ids = Object.keys(book.heads) as BranchId[];
  // 操作の説明から付いた名前（別の操作で分岐した枝）は、文の終わりの「。」を除いて出す。
  const own = new Map(ids.map(id => {
    const revision = readHead(book, id);
    return [id, revision ? getBookBranchName(revision).replace(/。$/u, '') : ''];
  }));
  const counts = new Map<string, number>();
  for (const name of own.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(ids.map(id => {
    const name = own.get(id)!;
    if ((counts.get(name) ?? 0) < 2) return [id, name];
    const number = (seen.get(name) ?? 0) + 1;
    seen.set(name, number);
    return [id, editScreenMessages.sameName(name, number)];
  }));
}

/** 枝の今の版の、画面に出す名前。見つからなければ空。 */
export function getBranchName(book: RouteBook, id: BranchId) {
  return listBranchNames(book).get(id) ?? '';
}

/** 訂正で止まった手（再生しなかった手）を、今の版に含むか。 */
export function isBlockedRevision(book: RouteBook, revision: BookRevision) {
  return revision.actions.some(group => group.some(id =>
    book.nodes[id]?.historical?.operationsApplied === false));
}

/** 枝自身か、分岐元をたどった祖先に、分かれた時点を失った印があるか。 */
export function hasInheritedForkReview(book: RouteBook, id: BranchId) {
  const visited = new Set<string>();
  let ref: BookBranchRef | null = { id, revision: book.heads[id] };
  while (ref && !visited.has(branchKey(ref))) {
    visited.add(branchKey(ref));
    if (getBookForkReview(book, ref)) return true;
    ref = book.revisions[branchKey(ref)]?.parent ?? null;
  }
  return false;
}

/**
 * 枝の経路の手が置いた仮定を、手順の一覧の印と同じ文で集める。手の印から手動処理の印を除いたものが
 * 仮定。訂正で止まった手とその後の手（成り立っていない手）は数えず、読めない記録の手は飛ばす。
 */
export function listBranchAssumptions(book: RouteBook, revision: BookRevision) {
  const labels = new Set<string>();
  for (const id of revision.actions.flat()) {
    const record = book.nodes[id];
    if (record?.historical?.operationsApplied === false) break;
    const decoded = decodeExecutableNode(record?.executable);
    if (!decoded.ok) continue;
    const processing = getProcessingLabels(decoded.value.processing, []);
    for (const label of getMoveLabels(decoded.value)) {
      if (!processing.includes(label)) labels.add(label);
    }
  }
  return [...labels];
}

// 止めた枝は着地点の有無によらず「停止」（停止の理由を着地点に持つ取り込んだ記録も同じ）。
// 確かめ直しが必要な枝は、着地点を出さずに「入力中」。
function readStatus(outcome: ReturnType<typeof readBookOutcome> | undefined): BranchStatus {
  const isStopped = outcome?.status === 'stopped' || outcome?.landing?.stopReason !== undefined;
  if (isStopped) return 'stopped';
  return outcome?.status === 'landed' ? 'landing' : 'editing';
}

/**
 * 今の版（heads）だけを、分岐元の枝の下に作った順で並べる。削除した枝の保持した版は出さない。
 * 分岐元が見つからない枝は、無誘発ルートの後ろに同じ段で出す。
 */
export function listBranchTree(book: RouteBook): BranchTreeNode[] {
  const ids = Object.keys(book.heads) as BranchId[];
  const names = listBranchNames(book);
  const parents = new Map<BranchId, BranchId | undefined>();
  for (const id of ids) {
    const parent = readHead(book, id)?.parent?.id;
    parents.set(id, parent && parent !== id && book.heads[parent] ? parent : undefined);
  }
  const visited = new Set<BranchId>();
  function build(id: BranchId): BranchTreeNode {
    visited.add(id);
    const revision = readHead(book, id);
    const children = ids.filter(child => parents.get(child) === id && !visited.has(child))
      .map(build);
    const needsReview = (revision !== undefined && isBlockedRevision(book, revision))
      || hasInheritedForkReview(book, id);
    const outcome = revision && readBookOutcome(book, revision);
    return { id, name: names.get(id) ?? '', ownName: revision ? getBookBranchName(revision) : '',
      status: readStatus(outcome), needsReview, children,
      assumptions: revision ? listBranchAssumptions(book, revision) : [],
      goal: outcome?.evaluation?.summary, isMarked: outcome?.reply?.marked === true };
  }
  const roots = [BASELINE_BRANCH_ID, ...ids.filter(id => id !== BASELINE_BRANCH_ID
    && parents.get(id) === undefined)].filter(id => book.heads[id]);
  return roots.map(id => (visited.has(id) ? undefined : build(id)))
    .filter((node): node is BranchTreeNode => node !== undefined);
}
