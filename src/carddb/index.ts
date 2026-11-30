import type { CardData, CardDbFile } from './types';

export { decodeCardDb } from './decode';
export type { CardData, CardDbFile } from './types';

/** 部分一致検索で一度に返す件数。 */
export const CARD_SEARCH_LIMIT = 30;

function normalizeForSearch(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase().replace(/[\u30a1-\u30f6\u30fd\u30fe]/gu,
    letter => String.fromCharCode(letter.charCodeAt(0) - 0x60));
}

/** 同名の別カードを CID 順に保持し、検索用の読みは一度だけ正規化する。 */
export function createCardDb(file: CardDbFile) {
  const byId = new Map<number, CardData>();
  const byName = new Map<string, CardData[]>();
  const sorted = [...file.cards].sort((left, right) => left.konamiId - right.konamiId);
  const entries = sorted.map(card => {
    byId.set(card.konamiId, card);
    const sameName = byName.get(card.name);
    if (sameName) sameName.push(card);
    else byName.set(card.name, [card]);
    return { card, name: normalizeForSearch(card.name), kana: normalizeForSearch(card.kana ?? '') };
  });
  const version = {
    generatedAt: file.generatedAt,
    specialSummonList: file.specialSummonList ?? null,
  };
  const getCard: ((konamiId: number) => CardData | undefined) & Partial<typeof version>
    = Object.assign((konamiId: number) => byId.get(konamiId), version);
  return {
    ...version, getCard,
    findByExactName: (name: string) => byName.get(name)?.slice() ?? [],
    search(query: string): CardData[] {
      const needle = normalizeForSearch(query);
      if (!needle) return [];
      const exact: CardData[] = [];
      const prefix: CardData[] = [];
      const partial: CardData[] = [];
      for (const { card, name, kana } of entries) {
        if (name === needle || kana === needle) exact.push(card);
        else if (name.startsWith(needle) || kana.startsWith(needle)) prefix.push(card);
        else if (name.includes(needle) || kana.includes(needle)) partial.push(card);
      }
      return exact.concat(prefix, partial).slice(0, CARD_SEARCH_LIMIT);
    },
  };
}
