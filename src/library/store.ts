import type { Diagnostic } from '../core';
import type { LibraryRecords } from './records';
import {
  commitPartition, getClientSnapshot, selectPartition, settlePartition,
} from './storeConflicts';

export { advanceStoreSnapshot } from './storeChanges';

/** 未ログインの区画は、どのアカウントの文字列とも区別する。 */
export type StoreOwner = string | null;

/** 開く場所は端末にだけ記録し、サーバーへの変更には数えない。 */
export interface LibrarySelection {
  deckId: string | null;
  routeId: string | null;
  branchId: string | null;
}

/** 変更の受領を確認できなかった理由。 */
export type SaveError = 'conflict' | 'offline' | 'expired' | 'quota' | 'acknowledgement';

/** 削除は null。登録の版とは別に、最後に書いた変更の ID を保存の版にする。 */
export interface PendingChange {
  id: string;
  /** 破損を確認した後、削除によって原文が消えても送信しない。 */
  isSuspended?: boolean;
  entries: readonly { key: string; baseRevision: string | null; value: string | null }[];
  error?: SaveError;
}

/** 競合時にはこの画面が入力した内容のまま書き出せる。 */
export interface StoreSnapshot {
  owner: StoreOwner;
  selection: LibrarySelection;
  records: LibraryRecords;
  revisions: Readonly<Record<string, string>>;
  pending: readonly PendingChange[];
  consent: boolean;
  conflict: boolean;
  conflictKeys: readonly string[];
  isLocalConflict?: true;
  refusal?: Diagnostic;
  selectionProblem?: Diagnostic;
}

/** 読み取り時点の版を渡し、同じトランザクションで検査・保存する。 */
export interface LibraryStore {
  listConflicts(owner: StoreOwner): Promise<ConflictCopy[]>;
  removeConflict(owner: StoreOwner, clientId: string, id: string): Promise<StoreSnapshot>;
  readShared(owner: StoreOwner): Promise<StoreSnapshot>;
  read(owner: StoreOwner, clientId: string): Promise<StoreSnapshot>;
  commit(owner: StoreOwner, clientId: string, base: StoreSnapshot, records: LibraryRecords,
    selection: LibrarySelection, changeId: string): Promise<StoreSnapshot>;
  select(owner: StoreOwner, clientId: string, selection: LibrarySelection): Promise<StoreSnapshot>;
  consent(owner: StoreOwner, clientId: string, granted: boolean): Promise<StoreSnapshot>;
  settle(owner: StoreOwner, clientId: string, changeId: string, outcome: 'saved' | SaveError):
    Promise<StoreSnapshot>;
}

/** 競合の時点の原文は、タブを閉じた後も所有者が書き出せる。 */
export interface ConflictCopy {
  id: string;
  clientId: string;
  records: LibraryRecords;
}

/** 競合したタブの内容は、同じ利用者の通常の読み込みとは区別して残す。 */
export interface StorePartition {
  current: StoreSnapshot;
  conflicts: ReadonlyMap<string, { clientId: string; snapshot: StoreSnapshot }>;
  origins: ReadonlyMap<string, {
    clientId: string;
    changeId: string;
    before: ReadonlyMap<string, string | null>;
  }>;
}

/** 更新がない読み取りや保存を拒否した場合には書き戻さない。 */
export type StoreTransaction = <Value>(owner: StoreOwner, mode: 'readonly' | 'readwrite',
  run: (partition?: StorePartition) => { value: Value; update?: StorePartition }) =>
    Promise<Value>;

function emptyPartition(owner: StoreOwner): StorePartition {
  const selection = { deckId: null, routeId: null, branchId: null };
  return { current: { owner, selection, records: {}, revisions: {}, pending: [], consent: false,
    conflict: false, conflictKeys: [] }, conflicts: new Map(), origins: new Map() };
}

/** 利用者・タブの切り分けと変更記録の処理を両アダプターで共有する。 */
export function createLibraryStore(transaction: StoreTransaction): LibraryStore {
  function update(owner: StoreOwner, clientId: string,
    apply: (saved: StorePartition) => StorePartition) {
    return transaction(owner, 'readwrite', (saved = emptyPartition(owner)) => {
      const next = apply(saved);
      const { refusal } = next.current;
      if (refusal) {
        if (refusal.code === 'owner-changed') return { value: next.current };
        // 拒否された変更は含めず、このタブの控えと他のタブの最新の変更を合わせて返す。
        const current = getClientSnapshot(saved, clientId);
        return { value: { ...current, refusal } };
      }
      const value = getClientSnapshot(next, clientId);
      return { value, update: next === saved ? undefined : next };
    });
  }
  return {
    read: (owner, clientId) => transaction(owner, 'readonly', (saved = emptyPartition(owner)) =>
      ({ value: getClientSnapshot(saved, clientId) })),
    readShared: owner => transaction(owner, 'readonly', (saved = emptyPartition(owner)) =>
      ({ value: saved.current })),
    listConflicts: owner => transaction(owner, 'readonly', (saved = emptyPartition(owner)) =>
      ({ value: Array.from(saved.conflicts, ([id, { clientId, snapshot }]) =>
        ({ id, clientId, records: snapshot.records })) })),
    removeConflict: (owner, clientId, id) => update(owner, clientId, saved => {
      const conflicts = new Map(saved.conflicts);
      conflicts.delete(id);
      return { ...saved, conflicts };
    }),
    commit: (owner, clientId, base, records, selection, id) =>
      update(owner, clientId, saved =>
        commitPartition(saved, clientId, base, records, selection, id)),
    select: (owner, clientId, selection) => update(owner, clientId, saved =>
      selectPartition(saved, clientId, selection)),
    consent: (owner, clientId, granted) => update(owner, clientId, saved =>
      ({ ...saved, current: { ...saved.current, consent: owner !== null && granted } })),
    settle: (owner, clientId, id, outcome) => update(owner, clientId, saved =>
      settlePartition(saved, clientId, id, outcome)),
  };
}

/** テストでは同じストアを複数の画面が共有する。 */
export function createMemoryStore(): LibraryStore {
  const partitions = new Map<StoreOwner, StorePartition>();
  return createLibraryStore(async (owner, _mode, run) => {
    const { value, update } = run(partitions.get(owner));
    if (update) partitions.set(owner, update);
    return value;
  });
}
