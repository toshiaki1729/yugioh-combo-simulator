import { getDeckVersionId, getRecordRoute, recordKey, type LibraryRecords } from './records';
import { readLibrary } from './readLibrary';
import { getParent } from './storeChanges';
import {
  advanceStoreSnapshot, type LibrarySelection, type LibraryStore, type PendingChange,
  type StoreSnapshot,
} from './store';

type RemoteFailure = 'offline' | 'expired' | 'quota';
type UnsavedReason = RemoteFailure | 'acknowledgement' | 'consent' | 'pending' | 'damaged';

/** 同じ変更を再送したときも、サーバーが受理した変更の ID を返す。 */
export type PublishResult =
  | { kind: 'acknowledged'; changeId: string }
  | { kind: 'conflict' }
  | { kind: 'failed'; code: RemoteFailure };

/** 所有者と各記録の基準版を照合し、変更単位で公開する。 */
export interface LibraryRemote {
  publish(owner: string, change: PendingChange): Promise<PublishResult>;
}

/** 競合した記録のキーは、該当するデッキやルートを表示するために使う。 */
export type SaveStatus =
  | { kind: 'saving' | 'saved' | 'localOnly' | 'memoryOnly' }
  | { kind: 'conflict'; keys: readonly string[] }
  | { kind: 'unsaved'; code: UnsavedReason };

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

interface Session {
  snapshot: StoreSnapshot;
  isMemoryOnly: boolean;
  suspended?: boolean;
  uploads: Promise<void>;
}

function getStatus(snapshot: StoreSnapshot): SaveStatus {
  if (snapshot.conflict) return { kind: 'conflict', keys: snapshot.conflictKeys };
  if (snapshot.owner === null || !Object.keys(snapshot.revisions).length) {
    return { kind: 'localOnly' };
  }
  if (!snapshot.consent) return { kind: 'unsaved', code: 'consent' };
  const error = snapshot.pending.find(change => change.error)?.error;
  if (error && error !== 'conflict') return { kind: 'unsaved', code: error };
  if (snapshot.pending.length) return { kind: 'unsaved', code: 'pending' };
  return { kind: 'saved' };
}

// 壊れたルートの送信は保留する。同じ記録を前提にした後の変更も追い越せない。
function findUpload(snapshot: StoreSnapshot, shouldRetry: boolean) {
  if (!snapshot.pending.length) return;
  const blocked = new Set<string>();
  const library = readLibrary(snapshot.records);
  const decks = new Map(library.routes.map(row => [row.id, row.book.deck]));
  for (const change of snapshot.pending) {
    const isBlocked = change.isSuspended || change.entries.some(({ key, value }) => {
      if (blocked.has(key)) return true;
      if (value !== null && blocked.size) {
        const parent = getParent(key, { [key]: value });
        if (parent && blocked.has(parent)) return true;
      }
      const id = getRecordRoute(key);
      if (id === undefined) return false;
      const route = recordKey('route', id);
      if (blocked.has(route) || Object.hasOwn(library.preserved, route)) return true;
      const deck = decks.get(id);
      return deck && (blocked.has(recordKey('deck', deck.deckId))
        || blocked.has(recordKey('deckVersion', deck.deckId, getDeckVersionId(library, deck))));
    });
    if (!isBlocked && change.error !== 'conflict' && (!change.error || shouldRetry)) return change;
    for (const { key } of change.entries) {
      blocked.add(key);
      const id = getRecordRoute(key);
      if (id !== undefined) blocked.add(recordKey('route', id));
    }
  }
}

async function publish(remote: LibraryRemote, owner: string, change: PendingChange) {
  const result = await remote.publish(owner, change);
  if (result.kind === 'failed') return result.code;
  if (result.kind === 'conflict') return 'conflict';
  return result.changeId === change.id ? 'saved' : 'acknowledgement';
}

/** 端末への保存は送信を待たない。再送時には、同意と未送信分をもう一度読み直す。 */
export function createLibraryClient(options: ClientOptions) {
  const { store, clientId, remote, onStatus } = options;
  const memoryOnly = options.memoryOnly ?? new Map<string | null, StoreSnapshot>();
  let current: Session | undefined;
  let opening: Promise<StoreSnapshot> | undefined;

  function requireSession(session = current): Session {
    if (!session || current !== session) throw new InactiveOwnerError();
    return session;
  }

  async function upload(session: Session, shouldRetry: boolean) {
    const { owner } = session.snapshot;
    if (!remote || owner === null) return;
    if (session.suspended || current !== session || session.isMemoryOnly) return;
    let snapshot = await store.readShared(owner);
    while (current === session && !session.suspended && !session.isMemoryOnly && snapshot.consent) {
      const change = findUpload(snapshot, shouldRetry);
      if (!change) break;
      onStatus?.({ kind: 'saving' });
      const outcome = await publish(remote, owner, change);
      if (current !== session || session.isMemoryOnly || session.suspended) return;
      await store.settle(owner, clientId, change.id, outcome);
      snapshot = await store.readShared(owner);
      if (outcome !== 'saved' && outcome !== 'conflict') break;
    }
    if (current !== session || session.isMemoryOnly || session.suspended) return;
    const visible = await store.read(owner, clientId);
    if (current !== session || session.isMemoryOnly || session.suspended) return;
    const status = getStatus(visible);
    if (status.kind === 'unsaved' && status.code === 'pending') {
      onStatus?.({ kind: 'unsaved', code: 'damaged' });
    } else onStatus?.(status);
  }

  function schedule(session: Session, shouldRetry = false) {
    session.uploads = session.uploads.then(() => upload(session, shouldRetry)).catch(() => {
      // 読み直しや受領の記録に失敗しても、端末には未送信の変更が残る。
      if (current === session && !session.suspended && !session.isMemoryOnly) {
        onStatus?.({ kind: 'unsaved', code: 'pending' });
      }
    });
    return session.uploads;
  }

  function adopt(session: Session, snapshot: StoreSnapshot, shouldUpload: boolean) {
    // 切り替え後に失敗した書き込みも、元の利用者が戻ったときに書き出せるようにする。
    if (session.isMemoryOnly) memoryOnly.set(snapshot.owner, snapshot);
    requireSession(session);
    session.snapshot = snapshot;
    if (session.suspended) return snapshot;
    if (session.isMemoryOnly) onStatus?.({ kind: 'memoryOnly' });
    else if (snapshot.refusal) return snapshot;
    else if (shouldUpload && snapshot.consent && remote
      && snapshot.owner !== null && snapshot.pending.length) {
      onStatus?.(snapshot.conflict ? getStatus(snapshot) : { kind: 'saving' });
      void schedule(session);
    } else onStatus?.(getStatus(snapshot));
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

  async function saveWithOutcome(base: StoreSnapshot, records: LibraryRecords,
    selection: LibrarySelection) {
    const session = requireSession();
    const { owner } = session.snapshot;
    if (owner !== base.owner) throw new InactiveOwnerError();
    const id = options.createChangeId();
    let next: StoreSnapshot | undefined;
    if (!session.isMemoryOnly) {
      try {
        next = await store.commit(owner, clientId, base, records, selection, id);
      } catch {
        session.isMemoryOnly = true;
      }
    }
    const result = next ?? advanceStoreSnapshot(base, records, selection, id);
    const snapshot = adopt(session, result, true);
    const isConflict = snapshot.pending.some(change =>
      change.id === id && change.error === 'conflict');
    return { snapshot, isConflict };
  }

  async function save(base: StoreSnapshot, records: LibraryRecords, selection: LibrarySelection) {
    return (await saveWithOutcome(base, records, selection)).snapshot;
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
    return adopt(session, next ?? { ...session.snapshot, selection }, false);
  }

  async function consent(granted: boolean) {
    const session = requireSession();
    const { owner } = session.snapshot;
    if (owner === null || session.isMemoryOnly) return session.snapshot;
    let next: StoreSnapshot;
    try {
      next = await store.consent(owner, clientId, granted);
    } catch {
      session.isMemoryOnly = true;
      next = session.snapshot;
    }
    return adopt(session, next, granted);
  }

  async function listConflicts() {
    const session = requireSession();
    const copies = await store.listConflicts(session.snapshot.owner);
    requireSession(session);
    return copies;
  }

  async function removeConflict(id: string) {
    const session = requireSession();
    const snapshot = await store.removeConflict(session.snapshot.owner, clientId, id);
    return adopt(session, snapshot, false);
  }

  function suspendPublication() {
    if (current) current.suspended = true;
  }

  return { open, close, save, saveWithOutcome, select, consent, suspendPublication,
    listConflicts, removeConflict,
    retry: () => schedule(requireSession(), true),
    whenIdle: () => requireSession().uploads };
}
