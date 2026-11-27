import { useEffect, useState } from 'react';
import { createCardDb } from '../../carddb';
import type { CardDbLoadResult } from '../../carddb/loadCardDb';

/** 読み込んだカードデータの検索・参照の窓口。 */
export type CardDb = ReturnType<typeof createCardDb>;

/** カードデータの読み込みの状態。失敗したときは利用者に見せる理由を持つ。 */
export type CardDbLoadState =
  | { status: 'loading' }
  | { status: 'failed'; reason: string }
  | { status: 'ready'; cardDb: CardDb };

/** 渡された読み込み処理でカードデータを一度だけ読み込む。 */
export function useCardDb(loadCards: () => Promise<CardDbLoadResult>): CardDbLoadState {
  const [load, setLoad] = useState<CardDbLoadState>({ status: 'loading' });
  useEffect(() => {
    let isCurrent = true;
    void loadCards().then(result => {
      if (!isCurrent) return;
      setLoad(result.ok
        ? { status: 'ready', cardDb: createCardDb(result.value) }
        : { status: 'failed', reason: result.reason });
    });
    return () => {
      isCurrent = false;
    };
  }, [loadCards]);
  return load;
}
