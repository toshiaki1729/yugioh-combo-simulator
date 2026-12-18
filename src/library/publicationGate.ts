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

// 送信を取りやめた分だけを外し、別の画面の応答待ちや既に届いた拒否は残す。
function cancelAttempt(saved: StorePartition, id: string, attempt: number,
  history: PublicationAttempts) {
  const attempts = new Map(saved.attempts);
  const waiting = history.waiting.filter(value => value !== attempt);
  if (waiting.length || history.hasUncertain) {
    attempts.set(id, { ...history, waiting });
    return stampPartition(saved, { ...saved, attempts });
  }
  attempts.delete(id);
  const { current } = saved;
  const submittedIds = current.submittedIds?.filter(value => value !== id);
  const unresolvedIds = current.unresolvedIds?.filter(value => value !== id);
  const settled = history.latest
    ? { ...current.settled, [id]: history.latest.reason } : current.settled;
  return stampPartition(saved, { ...saved, attempts,
    current: { ...current, submittedIds, unresolvedIds, settled } });
}

/** 変更 ID の記録を確定してから、控えへの移動と同じ区画で送信を開始する。 */
export function createPublicationGate(transaction: StoreTransaction)
  : NonNullable<LibraryStore['startPublication']> {
  return async (owner, base, start, id, isActive) => {
    function canStart({ current }: StorePartition) {
      return current.consent && (!isActive || isActive())
        && current.recoveryVersion === base.recoveryVersion
        && matchesRecord(current.pending, base.pending)
        && (!id || (current.pending.some(change => change.id === id)
          && !current.imagePendingIds?.includes(id)));
    }
    if (!id) {
      return transaction(owner, 'readonly', saved => {
        if (!saved || !canStart(saved)) return { value: false };
        start();
        return { value: true };
      });
    }
    const attempt = await transaction(owner, 'readwrite', saved => {
      if (!saved || !canStart(saved)) return { value: undefined };
      const { current } = saved;
      const submittedIds = [...new Set([...current.submittedIds ?? [], id])];
      const attempts = new Map(saved.attempts);
      const attempt = (saved.version ?? 0) + 1;
      const previous = attempts.get(id);
      const waiting = [...previous?.waiting ?? [], attempt];
      attempts.set(id, { ...previous, waiting });
      const next = { ...saved, attempts, current: { ...current, submittedIds } };
      const update = stampPartition(saved, next);
      return { value: attempt, update, isActive };
    });
    if (attempt === undefined) return false;
    // 確定を待つ間に同意の撤回や別の画面での復旧が済んでいることがある。
    return transaction(owner, 'readwrite', saved => {
      const history = saved?.attempts?.get(id);
      if (!saved || !history?.waiting.includes(attempt)) return { value: false };
      // 別の画面が後の番号で先に送信しても、送信順と失敗理由の優先順を一致させる。
      const hasNewerAttempt = history.waiting.at(-1) !== attempt
        || (history.latest !== undefined && history.latest.attempt > attempt);
      if (hasNewerAttempt || !canStart(saved)) {
        return { value: false, update: cancelAttempt(saved, id, attempt, history) };
      }
      start(attempt);
      return { value: true };
    });
  };
}
