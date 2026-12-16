import { StoreOperationError } from './receiptEvents';
import type { LibraryStore, StoreOwner, StoreSnapshot } from './store';

/** 所有者切り替えなどで書き込みを意図的に取り消した場合に限る。 */
export class CancelledTransaction extends Error {}

/** 初回の読み込みと、通知などで同じ画面を再確認する読み込みを区別する。 */
export interface GuardedStore extends LibraryStore {
  observe: LibraryStore['read'];
}

function isCancellation(error: unknown) {
  return error instanceof CancelledTransaction || error instanceof StoreOperationError;
}

/** 既存の再試行を使い切った時点で、操作を開始した区画だけを停止する。 */
export function guardStorage(store: LibraryStore, check: (owner: StoreOwner) => void,
  fail: (owner: StoreOwner) => never): GuardedStore {
  async function run<T>(owner: StoreOwner, operation: () => Promise<T>, retry?: () => Promise<T>) {
    check(owner);
    let result: T;
    try {
      result = await operation();
    } catch (error) {
      if (isCancellation(error)) throw error;
      if (retry) return run(owner, retry);
      return fail(owner);
    }
    check(owner);
    return result;
  }

  const settle: LibraryStore['settle'] = (...args) => {
    const [owner, , id, outcome] = args;
    const write = () => store.settle(...args);
    if (outcome !== 'saved' || owner === null || !store.retainReceipts) {
      return run(owner, write, write);
    }
    async function keepReceipt(): Promise<StoreSnapshot> {
      const result = await guarded.retainReceipts!(owner!, [id]);
      return result ?? guarded.readShared(owner);
    }
    return run(owner, write, keepReceipt);
  };

  const guarded: GuardedStore = {
    ...store,
    read: (owner, tab) => run(owner, () => store.read(owner, tab)),
    observe(owner, tab) {
      const read = () => store.read(owner, tab);
      return run(owner, read, read);
    },
    readShared: owner => run(owner, () => store.readShared(owner)),
    listConflicts: owner => run(owner, () => store.listConflicts(owner)),
    commit: (owner, ...args) => run(owner, () => store.commit(owner, ...args)),
    consent: (owner, ...args) => run(owner, () => store.consent(owner, ...args)),
    select: (owner, ...args) => run(owner, () => store.select(owner, ...args)),
    removeConflict: (owner, ...args) => run(owner, () => store.removeConflict(owner, ...args)),
    settle,
    ...guardOptionalMethods(store, run),
  };
  return guarded;
}

type Run = <T>(owner: StoreOwner, operation: () => Promise<T>,
  retry?: () => Promise<T>) => Promise<T>;

function guardOptionalMethods(store: LibraryStore, run: Run): Partial<LibraryStore> {
  const methods: Partial<LibraryStore> = {};
  if (store.listPendingChanges) {
    methods.listPendingChanges = owner => run(owner, () => store.listPendingChanges!(owner));
  }
  if (store.readCopies) {
    methods.readCopies = (owner, pending) => {
      const read = () => store.readCopies!(owner, pending);
      return run(owner, read, read);
    };
  }
  if (store.retainReceipts) {
    methods.retainReceipts = (owner, ...args) => {
      const write = () => store.retainReceipts!(owner, ...args);
      return run(owner, write, write);
    };
  }
  if (store.startPublication) {
    methods.startPublication = (owner, ...args) =>
      run(owner, () => store.startPublication!(owner, ...args));
  }
  if (store.reconcile) {
    methods.reconcile = (owner, ...args) => run(owner, () => store.reconcile!(owner, ...args));
  }
  return methods;
}
