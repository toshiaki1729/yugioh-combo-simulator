import { matchesRecord } from '../core';
import type { LibraryStore, SaveError, StorePartition, StoreTransaction } from './store';

/** 応答を待つ試行、受領が不明な過去の試行、送信順で最後の失敗を変更ごとに区別する。 */
export interface PublicationAttempts {
  waiting: readonly number[];
  hasUncertain?: boolean;
  latest?: { attempt: number; reason: SaveError };
}

/** 控えだけの変更も含め、同じ区画で確定した順に表示を更新する。 */
export function stampPartition(saved: StorePartition, next: StorePartition) {
  if (next === saved) return saved;
  return { ...next, version: (saved.version ?? 0) + 1 };
}

/** 送信開始と変更 ID の記録を、控えへの移動と同じ区画で直列化する。 */
export function createPublicationGate(transaction: StoreTransaction)
  : NonNullable<LibraryStore['startPublication']> {
  return (owner, base, start, id, isActive) =>
    transaction(owner, 'readwrite', saved => {
      if (!saved?.current.consent || (isActive && !isActive())) return { value: false };
      const { current } = saved;
      if (current.recoveryVersion !== base.recoveryVersion
        || !matchesRecord(current.pending, base.pending)) return { value: false };
      if (!id) {
        start();
        return { value: true };
      }
      if (!current.pending.some(change => change.id === id)
        || current.imagePendingIds?.includes(id)) return { value: false };
      const submittedIds = [...new Set([...current.submittedIds ?? [], id])];
      const attempts = new Map(saved.attempts);
      const attempt = (saved.version ?? 0) + 1;
      const previous = attempts.get(id);
      const waiting = [...previous?.waiting ?? [], attempt];
      attempts.set(id, { ...previous, waiting });
      const next = { ...saved, attempts, current: { ...current, submittedIds } };
      const update = stampPartition(saved, next);
      return { value: true, update, isActive, onWrite: () => start(attempt) };
    });
}
