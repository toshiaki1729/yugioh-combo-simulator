import { matchesRecord, type DecodeResult } from '../core';
import { refuseDamagedRoute, type RouteBook } from '../moves';
import { getRecordRoute, type Library, type LibraryRoute } from './records';

/** 下書きを開いたときの枝とは別に、現在の保存対象を確定前に確認する。 */
export function editLibraryRoute(current: LibraryRoute,
  edit: (route: LibraryRoute) => DecodeResult<LibraryRoute>): DecodeResult<LibraryRoute> {
  const refusal = refuseDamagedRoute(current.book);
  if (refusal) return refusal;
  const result = edit(current);
  if (!result.ok) return result;
  const { book } = result.value;
  const damage = refuseDamagedRoute(book);
  if (damage) return damage;
  // 別々に保存された同内容の版が複数あっても、編集前の保存先は変えない。
  const { deck } = current.book;
  if (book.deck === deck || !matchesRecord(book.deck, deck)) return result;
  const pinned = { ...book, deck };
  return { ok: true, value: { ...result.value, book: pinned } };
}

/** ルートの名前だけの変更も、保存の版に含める。 */
export function renameLibraryRoute(route: LibraryRoute, title: string) {
  return editLibraryRoute(route, ({ book }) => ({ ok: true, value: { ...route, title,
    book: { ...book, saveRevision: (BigInt(book.saveRevision) + 1n).toString() } } }));
}

/** 初手を差し替えても、保存の版は差し替え前のルートから進める。 */
export function replaceLibraryOpening(route: LibraryRoute, replacement: RouteBook) {
  return editLibraryRoute(route, ({ book }) => ({ ok: true, value: { ...route,
    book: { ...replacement, saveRevision: (BigInt(book.saveRevision) + 1n).toString() } } }));
}

/** 削除の確認後は、読めなかった原文も含めて指定のルートだけを外す。 */
export function deleteLibraryRoute(library: Library, id: string): Library {
  const routes = library.routes.filter(route => route.id !== id);
  const lockedRoutes = new Map(library.lockedRoutes);
  lockedRoutes.delete(id);
  const preserved = Object.fromEntries(Object.entries(library.preserved ?? {})
    .filter(([key]) => getRecordRoute(key) !== id));
  return { ...library, routes, preserved, lockedRoutes };
}
