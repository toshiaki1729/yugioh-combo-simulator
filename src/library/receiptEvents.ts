import type { StoreTransaction } from './store';

/** 入力や利用者の情報を通知に含めず、各画面が自分の区画を読み直す。 */
export function createReceiptEvents() {
  const listeners = new Set<() => void>();
  return {
    watch(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    notify() {
      for (const listener of listeners) listener();
    },
  };
}

/** 控えの結果が確定したときだけ、書き込みの完了を待って通知する。 */
export function observeReceipts(transact: StoreTransaction, notify: () => void): StoreTransaction {
  return async (owner, mode, run) => {
    let resolved = false;
    const value = await transact(owner, mode, saved => {
      const result = run(saved);
      const next = result.update?.current;
      if (next && saved?.current.unresolvedIds) {
        resolved = saved.current.unresolvedIds.some(id => !next.unresolvedIds?.includes(id));
      }
      return result;
    });
    if (resolved) notify();
    return value;
  };
}
