import type { CardDbFile } from '../src/carddb/types';

/** 元データの印刷を照合し、変換結果と理由別の件数を返す。 */
export function convertCards(rows: readonly unknown[], generatedAt: string,
  list?: { checkedAt: string; cids: readonly number[] }): {
  file: CardDbFile;
  stats: {
    converted: number;
    skippedWithoutJapaneseName: number;
    skippedWithoutCid: number;
    otherSkips: number;
    warningCounts: Record<string, number>;
    ignoredSpecialSummonCids?: { missingRows: number[]; nonMonsters: number[] };
  };
};
