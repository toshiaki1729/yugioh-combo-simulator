import { createReceiptEvents, observeReceipts } from './receiptEvents';
import type { RemoteImage } from './publication';
import {
  getCopies, getPendingCopies, reconcilePartition, retainReceipts, settlePublication,
} from './reconcile';
import { matchesRecord, type Diagnostic } from '../core';
import { createPublicationGate, stampPartition, type PublicationAttempts } from './publicationGate';
import { createPartitionViews } from './partitionViews';
import type { LibraryRecords } from './records';
import type { LibraryItem } from './operations';
import { commitPartition, selectPartition } from './storeConflicts';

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
export type SaveError =
  | 'conflict' | 'offline' | 'expired' | 'quota' | 'acknowledgement' | 'damaged';

/** 削除は null。登録の版とは別に、最後に書いた変更の ID を保存の版にする。 */
export interface PendingChange {
  id: string;
  /** 破損を確認した後、削除によって原文が消えても送信しない。 */
  isSuspended?: boolean;
  priorParents?: Readonly<Record<string, readonly string[]>>;
  guards?: readonly string[];
  restored?: readonly string[];
  dependencies?: readonly { key: string; baseRevision: string | null }[];
  entries: readonly { key: string; baseRevision: string | null; value: string | null }[];
  error?: SaveError;
}

/** 競合時にはこの画面が入力した内容のまま書き出せる。 */
export interface StoreSnapshot {
  owner: StoreOwner;
  selection: LibrarySelection;
  records: LibraryRecords;
  missing?: readonly string[];
  parents?: Readonly<Record<string, readonly string[]>>;
  recoveryVersion?: number;
  editRevisions?: Readonly<Record<string, string>>;
  imagePendingIds?: readonly string[];
  /** 競合を表示するときに限り、同じトランザクションの共有区画を添える。 */
  shared?: StoreSnapshot;
  settled?: Readonly<Record<string, 'acknowledged' | SaveError>>;
  submittedIds?: readonly string[];
  unresolvedIds?: readonly string[];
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
  reconcile?(owner: StoreOwner, clientId: string, base: StoreSnapshot, image: RemoteImage,
    isActive: () => boolean, acknowledged?: readonly string[], refreshOnly?: boolean):
    Promise<(StoreSnapshot & { recovery?: RecoveryDetails }) | undefined>;
  startPublication?(owner: string, base: StoreSnapshot, start: (attempt?: number) => void,
    id?: string, isActive?: () => boolean): Promise<boolean>;
  retainReceipts?(owner: string, ids: readonly string[], base?: StoreSnapshot):
    Promise<StoreSnapshot | undefined>;
  watchReceipts?(listener: () => void): () => void;
  readCopies?(owner: StoreOwner, includePending: boolean): Promise<CopyList>;
  listPendingChanges?(owner: StoreOwner): Promise<ConflictCopy[]>;
  listConflicts(owner: StoreOwner): Promise<ConflictCopy[]>;
  removeConflict(owner: StoreOwner, clientId: string, id: string): Promise<StoreSnapshot>;
  readShared(owner: StoreOwner): Promise<StoreSnapshot>;
  read(owner: StoreOwner, clientId: string): Promise<StoreSnapshot>;
  versionOf?(snapshot: StoreSnapshot): number | undefined;
  partitionOf?(result: StoreSnapshot | CopyList): StorePartition | undefined;
  commit(owner: StoreOwner, clientId: string, base: StoreSnapshot, records: LibraryRecords,
    selection: LibrarySelection, changeId: string, confirmedDeletion?: LibraryItem):
    Promise<StoreSnapshot>;
  select(owner: StoreOwner, clientId: string, selection: LibrarySelection): Promise<StoreSnapshot>;
  consent(owner: StoreOwner, clientId: string, granted: boolean): Promise<StoreSnapshot>;
  settle(owner: StoreOwner, clientId: string, changeId: string, outcome: 'saved' | SaveError,
    submitted?: PendingChange, shouldReconsider?: boolean, attempt?: number):
    Promise<StoreSnapshot>;
}

/** 競合の時点の原文は、タブを閉じた後も所有者が書き出せる。 */
export interface ConflictCopy {
  id: string;
  clientId: string;
  records: LibraryRecords;
  items: { key: string; operation: 'create' | 'update' | 'delete' }[];
  outcome: 'unsubmitted' | 'rejected' | 'uncertain' | 'acknowledged';
  rejectionReason?: Exclude<SaveError, 'conflict'>;
  awaitingReceipt: boolean;
}

/** 照合待ちの ID と書き出せる原文を同じ時点で取得する。 */
export interface CopyList {
  copies: ConflictCopy[];
  pending: ConflictCopy[];
  unresolvedIds: readonly string[];
  imagePendingIds?: readonly string[];
}

/** 今回作成した控えと、読み込み後に残った控え全体を区別する。 */
export interface RecoveryDetails {
  archivedChangeIds: string[];
  copies: ConflictCopy[];
}

/** 未送信の変更より後に、端末での編集や公開版の読み込みで置き換えた原文。 */
export interface ChangeOrigin {
  clientId: string;
  changeId: string;
  order?: number;
  before: ReadonlyMap<string, string | null>;
  beforeRevisions?: ReadonlyMap<string, string | null>;
  replaced?: ReadonlyMap<string, { value: string | null; revision: string | null }>;
}

/** 競合したタブの内容は、同じ利用者の通常の読み込みとは区別して残す。 */
export interface StorePartition {
  version?: number;
  current: StoreSnapshot;
  /** 別のタブで同じ変更を送ることがあるので、事前の拒否はその送信分だけ差し引く。 */
  attempts?: ReadonlyMap<string, PublicationAttempts>;
  order?: number;
  conflicts: ReadonlyMap<string, {
    clientId: string;
    snapshot: StoreSnapshot;
    boundedView?: Pick<StoreSnapshot, 'records' | 'revisions'>;
    order?: number;
    detached?: boolean;
  }>;
  origins: ReadonlyMap<string, ChangeOrigin>;
}

/** 更新がない読み取りや保存を拒否した場合には書き戻さない。 */
export type StoreTransaction = <Value>(owner: StoreOwner, mode: 'readonly' | 'readwrite',
  run: (partition?: StorePartition) => {
    value: Value; update?: StorePartition; isActive?: () => boolean; onWrite?: () => void;
  }) => Promise<Value>;

function emptyPartition(owner: StoreOwner): StorePartition {
  const selection = { deckId: null, routeId: null, branchId: null };
  return { current: { owner, selection, records: {}, revisions: {}, pending: [], consent: false,
    conflict: false, conflictKeys: [] }, conflicts: new Map(), origins: new Map() };
}

/** 利用者・タブの切り分けと変更記録の処理を両アダプターで共有する。 */
export function createLibraryStore(transact: StoreTransaction,
  events = createReceiptEvents()): LibraryStore {
  const transaction = observeReceipts(transact, events.notify);
  const { view, track, versionOf, partitionOf } = createPartitionViews();
  function update(owner: StoreOwner, clientId: string,
    apply: (saved: StorePartition) => StorePartition) {
    return transaction(owner, 'readwrite', (saved = emptyPartition(owner)) => {
      const next = stampPartition(saved, apply(saved));
      const { refusal } = next.current;
      if (refusal) {
        if (refusal.code === 'owner-changed') return { value: next.current };
        // 拒否された変更は含めず、このタブの控えと他のタブの最新の変更を合わせて返す。
        return { value: view(saved, clientId, { refusal }) };
      }
      const value = view(next, clientId);
      return { value, update: next === saved ? undefined : next };
    });
  }
  return {
    versionOf, partitionOf,
    startPublication: createPublicationGate(transaction),
    retainReceipts: (owner, ids, base) => transaction(owner, 'readwrite', saved => {
      if (!saved) return { value: undefined };
      const next = stampPartition(saved, retainReceipts(saved, ids));
      const value = base && !matchesRecord(base, saved.current)
        ? undefined : track(next, next.current);
      return { value, update: next === saved ? undefined : next };
    }),
    reconcile: (owner, clientId, base, image, isActive, acknowledged, refreshOnly) =>
      transaction(owner, 'readwrite', (saved = emptyPartition(owner)) => {
        if (!isActive()) return { value: undefined };
        let next = reconcilePartition(saved, clientId, base, image, acknowledged, refreshOnly);
        if (!next) return { value: undefined };
        if (acknowledged?.length && next.attempts?.size) {
          const attempts = new Map(next.attempts);
          for (const id of acknowledged) attempts.delete(id);
          next = { ...next, attempts };
        }
        next = stampPartition(saved, next);
        const archivedChangeIds = [...next.conflicts.keys()].filter(id => !saved.conflicts.has(id));
        const recovery = { archivedChangeIds, copies: getCopies(next) };
        const value = view(next, clientId, { recovery });
        return { value, update: next === saved ? undefined : next, isActive };
      }),
    watchReceipts: events.watch,
    readCopies: (owner, includePending) =>
      transaction(owner, 'readonly', (saved = emptyPartition(owner)) => ({
        value: track(saved, {
          copies: getCopies(saved), pending: includePending ? getPendingCopies(saved) : [],
          imagePendingIds: saved.current.imagePendingIds,
          unresolvedIds: saved.current.unresolvedIds ?? [] }),
      })),
    read: (owner, clientId) => transaction(owner, 'readonly', (saved = emptyPartition(owner)) =>
      ({ value: view(saved, clientId) })),
    readShared: owner => transaction(owner, 'readonly', (saved = emptyPartition(owner)) =>
      ({ value: track(saved, saved.current) })),
    listPendingChanges: owner => transaction(owner, 'readonly', (saved = emptyPartition(owner)) =>
      ({ value: getPendingCopies(saved) })),
    listConflicts: owner => transaction(owner, 'readonly', (saved = emptyPartition(owner)) =>
      ({ value: getCopies(saved) })),
    removeConflict: (owner, clientId, id) => update(owner, clientId, saved => {
      const conflicts = new Map(saved.conflicts);
      conflicts.delete(id);
      return { ...saved, conflicts };
    }),
    commit: (owner, clientId, { shared, ...base }, records, selection, id, confirmedDeletion) =>
      update(owner, clientId, saved =>
        commitPartition(saved, clientId, base, records, selection, id, confirmedDeletion)),
    select: (owner, clientId, selection) => update(owner, clientId, saved =>
      selectPartition(saved, clientId, selection)),
    consent: (owner, clientId, granted) => update(owner, clientId, saved =>
      ({ ...saved, current: { ...saved.current, consent: owner !== null && granted } })),
    settle: (owner, clientId, id, outcome, submitted, shouldReconsider, attempt) =>
      update(owner, clientId, saved =>
        settlePublication(saved, clientId, id, outcome, submitted, shouldReconsider, attempt)),
  };
}

/** テストでは同じストアを複数の画面が共有する。 */
export function createMemoryStore(): LibraryStore {
  const partitions = new Map<StoreOwner, StorePartition>();
  return createLibraryStore(async (owner, _mode, run) => {
    const { value, update, onWrite } = run(partitions.get(owner));
    if (update) partitions.set(owner, update);
    onWrite?.();
    return value;
  });
}
