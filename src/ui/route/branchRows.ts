import { branchKey, type BranchId, type Landing } from '../../core';
import { BASELINE_BRANCH_ID, getBookBranchName, type RouteBook } from '../../moves';
import type { BranchStatus } from './branchScreenMessages';

/** 枝の一覧の 1 行と、その枝から分かれた枝。 */
export interface BranchTreeNode {
  readonly id: BranchId;
  readonly name: string;
  readonly status: BranchStatus;
  readonly children: readonly BranchTreeNode[];
}

/** 枝の今の版の名前。見つからなければ空。 */
export function getBranchName(book: RouteBook, id: BranchId) {
  const revision = book.revisions[branchKey({ id, revision: book.heads[id] })];
  return revision ? getBookBranchName(revision) : '';
}

function readStatus(landing: Landing | undefined): BranchStatus {
  if (!landing) return 'editing';
  return landing.stopReason !== undefined ? 'stopped' : 'landing';
}

/**
 * 今の版（heads）だけを、分岐元の枝の下に作った順で並べる。削除した枝の保持した版は出さない。
 * 分岐元が見つからない枝は、無誘発ルートの後ろに同じ段で出す。
 */
export function listBranchTree(book: RouteBook): BranchTreeNode[] {
  const ids = Object.keys(book.heads) as BranchId[];
  const parents = new Map<BranchId, BranchId | undefined>();
  const statuses = new Map<BranchId, BranchStatus>();
  for (const id of ids) {
    const revision = book.revisions[branchKey({ id, revision: book.heads[id] })];
    const parent = revision?.parent?.id;
    parents.set(id, parent && parent !== id && book.heads[parent] ? parent : undefined);
    statuses.set(id, readStatus(revision?.landing));
  }
  const visited = new Set<BranchId>();
  function build(id: BranchId): BranchTreeNode {
    visited.add(id);
    const children = ids.filter(child => parents.get(child) === id && !visited.has(child))
      .map(build);
    return { id, name: getBranchName(book, id), status: statuses.get(id)!, children };
  }
  const roots = [BASELINE_BRANCH_ID, ...ids.filter(id => id !== BASELINE_BRANCH_ID
    && parents.get(id) === undefined)].filter(id => book.heads[id]);
  return roots.map(id => (visited.has(id) ? undefined : build(id)))
    .filter((node): node is BranchTreeNode => node !== undefined);
}
