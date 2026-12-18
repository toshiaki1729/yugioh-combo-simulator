import {
  branchKey, type BranchId, type DecodeResult, type Diagnostic, type HistoricalView,
} from '../core';
import type { CardLookup } from '../deck';
import {
  getBookRevision, getBookBranchName, getBookNode, withRecordedLanding,
  openBookBranch, viewBookRevision, type BookBranchRef,
} from '../moves';
import { refuseLibrary } from './libraryMessages';
import { recordKey, type LibraryRoute, type RouteRecovery } from './records';
import { listRevisionCards } from './catalogCards';

/** 同じ手順を使う版を列挙し、実行できない理由を版ごとに残す。 */
export function checkSavedBranches(route: LibraryRoute, recovery: RouteRecovery,
  problems: Diagnostic[]) {
  const { book } = route;
  for (const [key, row] of Object.entries(book.revisions)) {
    const ids = row.actions.flat();
    const missing = ids.find(id => recovery.missingExecutables.has(id)
      || (!book.nodes[id] && !recovery.missingViews.has(id)));
    const path = ['records', recordKey('branch', route.id, key)];
    let failure;
    if (missing) {
      recovery.missingExecutables.add(missing);
      failure = refuseLibrary('replay-unavailable', [...path, missing]);
    } else if (recovery.cardIds.length) {
      const required = listRevisionCards(book, row, recovery.replacementOwners);
      const missingCards = recovery.cardIds.filter(id => required.has(id));
      if (missingCards.length) {
        failure = refuseLibrary('card-unavailable', path);
        failure.diagnostic.detail = missingCards.join(', ');
      }
    }
    if (!failure) continue;
    recovery.blocked.set(key, failure.diagnostic);
    problems.push(failure.diagnostic);
  }
}

/** アーカイブの索引を補った行を、復旧済みの枝と取り違えない。 */
export function getSavedRevision(route: LibraryRoute, target: BranchId | BookBranchRef) {
  const { book, recovery, id } = route;
  const ref = typeof target === 'string'
    ? { id: target, revision: recovery?.missingHeads[target] ?? book.heads[target] } : target;
  const key = branchKey(ref);
  if (recovery?.revisionKeys.includes(key)) {
    return refuseLibrary('branch-unavailable', ['records', recordKey('branch', id, key)]);
  }
  return getBookRevision(book, ref);
}

/** 一手の表示が読めなくても、前後の手順や当時の着地点はそのまま返す。 */
export function viewSavedRevision(route: LibraryRoute, target: BranchId | BookBranchRef) {
  const { book, recovery } = route;
  const found = getSavedRevision(route, target);
  if (!found.ok) return found;
  const revision = found.value;
  const name = getBookBranchName(revision);
  if (!revision.actions.some(group => group.some(id => recovery?.missingViews.has(id)))) {
    const read = viewBookRevision(book, target);
    if (!read.ok) return read;
    const actions = read.value.actions.map(group => group.map((value):
      DecodeResult<HistoricalView> => ({ ok: true, value })));
    return { ok: true, value: { ...read.value, name, actions } } as const;
  }
  const actions = revision.actions.map(group => group.map((id): DecodeResult<HistoricalView> => {
    const view = getBookNode(book, id)?.historical;
    if (!view) {
      return refuseLibrary('view-unavailable', ['records', recordKey('node', route.id, id)]);
    }
    const landing = id === revision.branch.tip && revision.landing;
    return { ok: true, value: landing ? withRecordedLanding(view, landing) : view };
  }));
  return { ok: true, value: { name, branch: revision.branch,
    actions, landing: revision.landing } } as const;
}

/** 実行できない版を除き、保存した定義で編集を再開する。 */
export function openSavedBranch(route: LibraryRoute, id: BranchId, getCard: CardLookup) {
  const { catalog, recovery } = route;
  const row = getSavedRevision(route, id);
  if (!row.ok) return row;
  const blocked = recovery?.blocked.get(branchKey(row.value.branch));
  if (blocked) return { ok: false as const, diagnostic: blocked };
  return openBookBranch(route.book, id, catalog, getCard);
}
