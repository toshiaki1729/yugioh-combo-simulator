import type { BookRevision, RouteBook } from '../../moves';

// 手順を変えて前の版を置き換える操作。妨害の内訳・印・停止だけの版（revision）や、続きの入力と
// 取り消し（continue・undo）は、前の版の手順を別の手順に変えない。
const movingChanges: ReadonlySet<BookRevision['change']['kind']> = new Set(['replace',
  'insertBefore', 'restore', 'repair']);

/**
 * 今の版ではない版のうち、手順があり、訂正・挿入・戻す・修復で別の手順に置き換えられた版があるか。
 * メモだけを足した版や、取り消す前の版は数えない。初手の「使わない」の切り替えを止める理由になる。
 */
export function hasEarlierRevisionActions(book: RouteBook) {
  const replaced = new Set<string>();
  for (const revision of Object.values(book.revisions)) {
    const { id, previousRevision } = revision.branch;
    if (previousRevision && movingChanges.has(revision.change.kind)) {
      replaced.add(`${id}\n${previousRevision}`);
    }
  }
  return Object.values(book.revisions).some(revision => {
    const { id, revision: name } = revision.branch;
    return book.heads[id] !== name && revision.actions.length > 0
      && replaced.has(`${id}\n${name}`);
  });
}

/** 今の版（枝の一覧に出る版）のどれかに手順があるか。 */
export function hasCurrentActions(book: RouteBook) {
  return Object.values(book.revisions).some(revision =>
    book.heads[revision.branch.id] === revision.branch.revision && revision.actions.length > 0);
}

/**
 * 今の版のどれかに手順があるか、手順を置き換えた前の版が残っているか。「使わない」の切り替えと初手の
 * 作り直しを止める。訂正の後に今の版の手順をすべて取り消しても、置き換えた前の版の手順は残る。
 */
export function hasBookActions(book: RouteBook) {
  return hasCurrentActions(book) || hasEarlierRevisionActions(book);
}
