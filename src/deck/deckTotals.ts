import type { DeckDraft } from './deckDraft';

/** 不正な入力は問題として残し、ほかの行の集計には混ぜない。 */
export function isValidCount(copies: number): boolean {
  return Number.isSafeInteger(copies) && copies > 0;
}

function sumCopies(entries: readonly { copies: number }[]): number {
  return entries.reduce((sum, { copies }) => isValidCount(copies) ? sum + copies : sum, 0);
}

/** main は登録済みの合計。unregistered は部分登録で未登録の残り枚数。 */
export function getDeckTotals(draft: DeckDraft) {
  const main = sumCopies(draft.entries.main) + sumCopies(draft.kindSlots);
  const hasSize = draft.registration === 'partial' && Number.isSafeInteger(draft.partialMainSize);
  const unregistered = hasSize
    ? Math.max(0, draft.partialMainSize - main) : 0;
  return {
    main, unregistered, extra: sumCopies(draft.entries.extra), side: sumCopies(draft.entries.side),
  };
}
