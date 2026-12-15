import { matchesRecord } from '../core';
import { isItemRemoval, refuseStaleLibrary } from './deletion';
import type { LoadResult } from './reconcile';
import { createSaveDisplay, type Session } from './saveDisplay';
import type { SaveStatus } from './saveStatus';
import { mergeMemoryRecords } from './storeChanges';
import type { LibraryRecords } from './records';
import type { LibraryItem } from './operations';
import { getHeldChanges, type RemoteImage } from './publication';
import { reconcileRemote } from './remoteChanges';
import {
  advanceStoreSnapshot, type LibrarySelection, type LibraryStore, type PendingChange,
  type StoreSnapshot,
} from './store';

const syncMessages = {
  'deletion-unavailable': 'このブラウザに保存した変更を確認できないため、削除できません。もう一度お試しください。',
};

type RemoteFailure = 'offline' | 'expired' | 'quota' | 'damaged';
export type { SaveStatus } from './saveStatus';

export type { LoadResult } from './reconcile';

/** 同じ変更を再送したときも、サーバーが受理した変更の ID を返す。 */
export type PublishResult =
  | { kind: 'acknowledged'; changeId: string }
  | { kind: 'conflict' }
  | { kind: 'failed'; code: RemoteFailure; definitive?: true };

/** 所有者と各記録の基準版を照合し、変更単位で公開する。 */
export interface LibraryRemote {
  isAcknowledged?(owner: string, id: string): Promise<boolean
    | { kind: 'failed'; code: RemoteFailure }>;
  read?(owner: string): Promise<{ kind: 'loaded'; image: RemoteImage }
    | { kind: 'failed'; code: RemoteFailure }>;
  publish(owner: string, change: PendingChange): Promise<PublishResult>;
}

/** 画面の切り替えで無効になった呼び出しは、以前の利用者の記録を返さない。 */
export class InactiveOwnerError extends Error {}

type MemorySnapshot = StoreSnapshot & { hasSelectedInMemory?: boolean };

interface ClientOptions {
  store: LibraryStore;
  memoryOnly?: Map<string | null, MemorySnapshot>;
  clientId: string;
  createChangeId: () => string;
  remote?: LibraryRemote;
  onStatus?: (status: SaveStatus) => void;
}

/** 端末への保存は送信を待たない。再送時には、同意と未送信分をもう一度読み直す。 */
export function createLibraryClient(options: ClientOptions) {
  const { store, clientId, remote } = options;
  const memoryOnly = options.memoryOnly ?? new Map<string | null, MemorySnapshot>();
  let current: Session | undefined;
  let opening: Promise<StoreSnapshot> | undefined;

  function requireSession(session = current): Session {
    if (!session || current !== session) throw new InactiveOwnerError();
    return session;
  }

  const display = createSaveDisplay(options, () => current);

  function adopt(session: Session, snapshot: StoreSnapshot, shouldUpload: boolean,
    volatile = false) {
    requireSession(session);
    if (volatile) {
      session.isMemoryOnly = true;
      memoryOnly.set(snapshot.owner, snapshot);
    } else if (session.isMemoryOnly) {
      snapshot = session.snapshot;
    }
    display.report(session, snapshot, shouldUpload && !!remote);
    // 区画の確定と画面の反映の間に受領が届いた場合も確認する。
    display.checkReceipts();
    return snapshot;
  }

  async function open(owner: string | null) {
    current = undefined;
    const retained = memoryOnly.get(owner);
    const request = retained ? Promise.resolve(retained) : store.read(owner, clientId);
    opening = request;
    const snapshot = await request;
    if (opening !== request) throw new InactiveOwnerError();
    current = { snapshot, isMemoryOnly: !!retained, uploads: Promise.resolve() };
    return adopt(current, snapshot, false);
  }

  function close() {
    current = undefined;
    opening = undefined;
  }

  function refuse(session: Session, refusal: StoreSnapshot['refusal']) {
    const snapshot = { ...requireSession(session).snapshot, refusal };
    display.report(session, snapshot, false, session.shared);
    display.checkReceipts();
    return { snapshot, isConflict: false };
  }

  async function saveWithOutcome(base: StoreSnapshot, records: LibraryRecords,
    selection: LibrarySelection, confirmedDeletion?: LibraryItem) {
    const session = requireSession();
    const { owner } = session.snapshot;
    if (owner !== base.owner) throw new InactiveOwnerError();
    const id = options.createChangeId();
    let next: StoreSnapshot | undefined;
    if (!session.isMemoryOnly) {
      try {
        next = await store.commit(owner, clientId, base, records, selection, id, confirmedDeletion);
      } catch {
        // 区画を確認できない間は、削除以外の操作だけを画面に残す。
      }
    }
    if (!next && owner !== null && isItemRemoval(base, records, confirmedDeletion)) {
      const code = 'deletion-unavailable';
      const refusal = { code, path: [], reason: syncMessages[code] };
      return refuse(session, refusal);
    }
    // 切り替え前の入力も、元の利用者の最新の控えに同じ基準で反映する。
    if (!next) {
      const retained: MemorySnapshot = memoryOnly.get(owner) ?? base;
      const merged = mergeMemoryRecords(base, records, retained, confirmedDeletion);
      if (!merged) return refuse(session, refuseStaleLibrary());
      base = retained;
      records = merged;
      if (current !== session && retained.hasSelectedInMemory) selection = retained.selection;
    }
    const result = next ?? advanceStoreSnapshot(base, records, selection, id, confirmedDeletion);
    if (!next && current !== session) memoryOnly.set(owner, result);
    const snapshot = adopt(session, result, true, !next);
    const isConflict = snapshot.pending.some(change =>
      change.id === id && change.error === 'conflict');
    return { snapshot, isConflict };
  }

  async function save(base: StoreSnapshot, records: LibraryRecords, selection: LibrarySelection,
    confirmedDeletion?: LibraryItem) {
    return (await saveWithOutcome(base, records, selection, confirmedDeletion)).snapshot;
  }

  async function select(selection: LibrarySelection) {
    const session = requireSession();
    let next: StoreSnapshot | undefined;
    if (!session.isMemoryOnly) {
      try {
        next = await store.select(session.snapshot.owner, clientId, selection);
      } catch {
        session.isMemoryOnly = true;
      }
    }
    if (next) return adopt(session, next, false);
    const retained: MemorySnapshot = { ...session.snapshot, selection };
    if (!matchesRecord(session.snapshot.selection, selection)) retained.hasSelectedInMemory = true;
    return adopt(session, retained, false, true);
  }

  async function consent(granted: boolean) {
    const session = requireSession();
    const { owner } = session.snapshot;
    if (owner === null || session.isMemoryOnly) return session.snapshot;
    let next: StoreSnapshot;
    try {
      next = await store.consent(owner, clientId, granted);
    } catch {
      return adopt(session, session.snapshot, false, true);
    }
    return adopt(session, next, granted);
  }

  async function recover(refreshOnly: boolean): Promise<LoadResult> {
    const session = requireSession();
    const displayed = session.snapshot;
    const active = () => current === session && session.snapshot === displayed
      && !session.suspended && !session.isMemoryOnly;
    if (session.recovering) return { kind: 'failed', code: 'pending' };
    session.recovering = true;
    try {
      const result = await reconcileRemote(store, displayed.owner, clientId, remote, active,
        refreshOnly);
      if (result.kind === 'failed') return result;
      if (!active()) return { kind: 'failed', code: 'pending' };
      return { ...result, snapshot: adopt(session, result.snapshot, false) };
    } finally {
      session.recovering = false;
      if (current === session) display.checkReceipts();
    }
  }

  async function readCopies(includePending = true) {
    const session = requireSession();
    const { owner } = session.snapshot;
    const result = store.readCopies ? await store.readCopies(owner, includePending) : {
      copies: await store.listConflicts(owner),
      pending: includePending ? await store.listPendingChanges?.(owner) ?? [] : [],
      unresolvedIds: session.snapshot.unresolvedIds ?? [],
    };
    requireSession(session);
    return result;
  }

  async function listHeldChanges() {
    const session = requireSession();
    const { owner } = session.snapshot;
    if (owner === null) return [];
    const snapshot = await store.readShared(owner);
    requireSession(session);
    return getHeldChanges(snapshot);
  }

  async function listConflicts() {
    const session = requireSession();
    const copies = await store.listConflicts(session.snapshot.owner);
    requireSession(session);
    return copies;
  }

  async function listPendingChanges() {
    const session = requireSession();
    const copies = await store.listPendingChanges?.(session.snapshot.owner) ?? [];
    requireSession(session);
    return copies;
  }

  async function removeConflict(id: string) {
    const session = requireSession();
    if (session.isMemoryOnly) return adopt(session, session.snapshot, false);
    const snapshot = await store.removeConflict(session.snapshot.owner, clientId, id);
    return adopt(session, snapshot, false);
  }

  function suspendPublication() {
    if (current) current.suspended = true;
  }

  return { open, close, save, saveWithOutcome, select, consent, suspendPublication,
    listConflicts, listHeldChanges, listPendingChanges, removeConflict,
    subscribe: display.subscribe, readCopies,
    loadWinner: () => recover(false), refreshReceipts: () => recover(true),
    retry: () => display.schedule(requireSession(), true),
    whenIdle: () => requireSession().uploads };
}
