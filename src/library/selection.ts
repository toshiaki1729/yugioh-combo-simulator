import type { Diagnostic } from '../core';
import { BASELINE_BRANCH_ID } from '../moves';
import { readLibrary } from './readLibrary';
import type { Library } from './records';
import type { LibrarySelection, StoreSnapshot } from './store';

const selectionMessages = {
  'selection-deck-missing': '選んだデッキが見つかりません。',
  'selection-route-missing': '選んだルートが見つかりません。',
  'selection-branch-missing': '選んだ枝が見つかりません。',
};

function reportMissing(code: keyof typeof selectionMessages, selection: LibrarySelection) {
  const selectionProblem = { code, path: ['selection'], reason: selectionMessages[code] };
  return { selection, selectionProblem };
}

/** 他の画面で削除された場合は選択を戻す。記録が壊れた枝は元の選択のまま表示する。 */
export function resolveSelection(library: Library, selection: LibrarySelection):
  { selection: LibrarySelection; selectionProblem?: Diagnostic } {
  const { deckId, routeId, branchId } = selection;
  if (deckId !== null && !library.decks.some(deck => deck.draft.deckId === deckId)) {
    return reportMissing('selection-deck-missing', { deckId: null, routeId: null, branchId: null });
  }
  if (routeId === null) return { selection };
  const route = library.routes.find(row => row.id === routeId && row.book.deck.deckId === deckId);
  if (!route) {
    return reportMissing('selection-route-missing', { deckId, routeId: null, branchId: null });
  }
  if (branchId !== null && !Object.hasOwn(route.book.heads, branchId)
    && !Object.hasOwn(route.recovery?.missingHeads ?? {}, branchId)) {
    return reportMissing('selection-branch-missing',
      { ...selection, branchId: BASELINE_BRANCH_ID });
  }
  return { selection };
}

/** 選択を保存するトランザクション内で、現在の記録と照合する。 */
export function selectSnapshot(snapshot: StoreSnapshot, selection: LibrarySelection):
  StoreSnapshot {
  const checked = resolveSelection(readLibrary(snapshot.records), selection);
  return { ...snapshot, selection: checked.selection, selectionProblem: checked.selectionProblem };
}
