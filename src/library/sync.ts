import { matchesRecord } from '../core';
import { isItemRemoval } from './deletion';
import {
  captureInput, discardCopy, getLocalFailure, LocalStorageFailure, storageForTab,
} from './localFailure';
import { checkLibrarySize } from './storeChanges';
import { createOwnerJournal } from './ownerJournal';
import type { LoadResult } from './reconcile';
import { createSaveDisplay, type Session } from './saveDisplay';
import type { SaveStatus } from './saveStatus';
import type { LibraryRecords } from './records';
import type { LibraryItem } from './operations';
import { getHeldChanges, type RemoteImage } from './publication';
import { reconcileRemote } from './remoteChanges';
import {
  type LibrarySelection, type LibraryStore, type PendingChange,
  type StoreSnapshot,
} from './store';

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

interface ClientOptions {
  store: LibraryStore;
  memoryOnly?: Map<string | null, StoreSnapshot>;
  clientId: string;
  createChangeId: () => string;
  remote?: LibraryRemote;
  onStatus?: (status: SaveStatus) => void;
}

/** 端末への保存は送信を待たない。再送時には、同意と未送信分をもう一度読み直す。 */
export function createLibraryClient(options: ClientOptions) {
  const { clientId, remote } = options;
  const memory = options.memoryOnly ?? new Map<string | null, StoreSnapshot>();
  const store = storageForTab(memory, options.store);
  const queued = new WeakMap<LibraryRecords, StoreSnapshot['owner']>();
  let displayedOwner: StoreSnapshot['owner'] | undefined;
  let current: Session | undefined;
  let opening: Promise<StoreSnapshot> | undefined;

  function requireSession(session = current): Session {
    if (!session || current !== session) throw new InactiveOwnerError();
    if (session.journal.failed()) throw new LocalStorageFailure(session.snapshot.owner);
    return session;
  }

  const display = createSaveDisplay({ ...options, store }, () => current);

  async function adopt(session: Session, snapshot: StoreSnapshot, shouldUpload: boolean,
    changeId?: string) {
    requireSession(session);
    const saved = await display.adopt(session, snapshot, shouldUpload && !!remote, changeId);
    requireSession(session);
    return saved;
  }

  async function open(owner: string | null) {
    close();
    displayedOwner = owner;
    const journal = createOwnerJournal(owner, memory, store, clientId);
    const request = journal.read();
    opening = request;
    const snapshot = await request;
    if (opening !== request) throw new InactiveOwnerError();
    current = { snapshot, journal, uploads: Promise.resolve() };
    return adopt(current, snapshot, false);
  }

  function close() {
    displayedOwner = undefined;
    current = undefined;
    opening = undefined;
  }

  function capture(records: LibraryRecords) {
    const { owner } = requireSession().snapshot;
    queued.set(records, owner);
    return captureInput(memory, owner, records);
  }

  async function saveWithOutcome(base: StoreSnapshot, records: LibraryRecords,
    selection: LibrarySelection, confirmedDeletion?: LibraryItem) {
    const session = requireSession();
    const { owner } = session.snapshot;
    if (owner !== base.owner) throw new InactiveOwnerError();
    const id = options.createChangeId();
    const { journal } = session;
    const order = journal.begin();
    const deletion = isItemRemoval(base, records, confirmedDeletion);
    // 画面で受け付けた順番は、後から書き込みを開始しても変えない。
    const queuedHere = queued.get(records) === owner;
    if (queuedHere) queued.delete(records);
    const captureHere = !deletion && !queuedHere && !matchesRecord(base.records, records)
      && !checkLibrarySize(records);
    const release = captureHere ? captureInput(memory, owner, records, id) : undefined;
    const next = await store.commit(owner, clientId, base, records, selection, id,
      confirmedDeletion);
    journal.accept(order, next);
    if (next.refusal) release?.();
    const snapshot = await adopt(session, next, true, id);
    release?.();
    const isConflict = next.pending.some(change =>
      change.id === id && change.error === 'conflict');
    return { snapshot, isConflict };
  }

  async function save(base: StoreSnapshot, records: LibraryRecords, selection: LibrarySelection,
    confirmedDeletion?: LibraryItem) {
    return (await saveWithOutcome(base, records, selection, confirmedDeletion)).snapshot;
  }

  async function select(selection: LibrarySelection) {
    const session = requireSession();
    const { journal } = session;
    const order = journal.begin();
    const next = await store.select(session.snapshot.owner, clientId, selection);
    journal.accept(order, next);
    return adopt(session, next, false);
  }

  async function consent(granted: boolean) {
    const session = requireSession();
    const { owner } = session.snapshot;
    if (owner === null) return session.snapshot;
    const next = await store.consent(owner, clientId, granted);
    return adopt(session, next, granted);
  }

  async function recover(refreshOnly: boolean): Promise<LoadResult> {
    const session = requireSession();
    const displayed = session.snapshot;
    const active = () => current === session && session.snapshot === displayed
      && !session.suspended && !session.journal.failed();
    if (session.recovering) return { kind: 'failed', code: 'pending' };
    session.recovering = true;
    let result: LoadResult | undefined;
    try {
      result = await reconcileRemote(store, displayed.owner, clientId, remote, active,
        refreshOnly, session.journal);
      if (result.kind === 'failed') return result;
      if (!active()) return { kind: 'failed', code: 'pending' };
      await session.journal.refresh();
      // 復旧直後の読み取り中にも別の画面が送信を終え得る。最後に届いた版で一覧も確定する。
      if (active()) await session.journal.refresh();
    } finally {
      session.recovering = false;
      if (current === session && result?.kind !== 'loaded') await display.catchUp();
    }
    if (session.journal.failed()) throw new LocalStorageFailure(displayed.owner);
    if (!active()) return { kind: 'failed', code: 'pending' };
    const snapshot = session.journal.adopt(result.snapshot);
    const copies = session.journal.copies(false)?.copies ?? result.copies;
    session.journal.offer({ copies, pending: [] });
    display.report(session, snapshot);
    return { ...result, snapshot, copies };
  }

  async function readCopies(includePending = true) {
    const session = requireSession();
    const result = await session.journal.readCopies(includePending);
    requireSession(session);
    session.journal.offer(result);
    display.publishObservation(session);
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
    return (await readCopies(false)).copies;
  }

  async function listPendingChanges() {
    return (await readCopies()).pending;
  }

  async function removeConflict(id: string) {
    const session = requireSession();
    const snapshot = await store.removeConflict(session.snapshot.owner, clientId, id);
    const installed = await adopt(session, snapshot, false);
    if (!installed.refusal) discardCopy(memory, snapshot.owner, id);
    return installed;
  }

  function suspendPublication() {
    if (current) current.suspended = true;
  }

  return { open, close, capture, save, saveWithOutcome, select, consent, suspendPublication,
    listConflicts, listHeldChanges, listPendingChanges, removeConflict,
    subscribe: display.subscribe, readCopies, catchUp: display.catchUp,
    loadWinner: () => recover(false), refreshReceipts: () => recover(true),
    failed: () => !current || current.journal.failed(),
    failure: () => displayedOwner === undefined
      ? undefined : getLocalFailure(memory, displayedOwner),
    retry: () => current ? display.schedule(current, true) : Promise.resolve(false),
    whenIdle: () => current?.uploads ?? Promise.resolve() };
}
