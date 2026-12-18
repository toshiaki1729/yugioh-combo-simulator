import type { StoreTransaction } from './store';

/** データの検査や控えの生成中に起きた例外を、端末の読み書きの失敗と区別する。 */
export class StoreOperationError extends Error {}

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

/** 送信待ちや控えだけを変えた場合も、区画の書き込みが確定してから通知する。 */
export function observeReceipts(transact: StoreTransaction, notify: () => void): StoreTransaction {
  return async (owner, mode, run) => {
    let hasUpdate = false;
    const value = await transact(owner, mode, saved => {
      try {
        const result = run(saved);
        hasUpdate = result.update !== undefined;
        return result;
      } catch (cause) {
        throw new StoreOperationError('store-operation', { cause });
      }
    });
    if (hasUpdate) notify();
    return value;
  };
}
