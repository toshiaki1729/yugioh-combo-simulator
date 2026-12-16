import { matchesRecord } from '../core';
import { deriveSaveState, type SaveStatus } from './saveStatus';
import type { OwnerJournal } from './ownerJournal';
import { readPartitionView } from './partitionViews';
import { uploadPending } from './remoteChanges';
import type { LibraryStore, StoreSnapshot } from './store';
import type { LibraryRemote } from './sync';

/** 入力の版が変わったら、前の表示に対する読み取り結果を使わない。 */
export interface Session {
  snapshot: StoreSnapshot;
  journal: OwnerJournal;
  reported?: number;
  reportedShared?: StoreSnapshot;
  suspended?: boolean;
  recovering?: boolean;
  uploads: Promise<void>;
  sending?: string;
  automatic?: number;
}

type Listener = (snapshot: StoreSnapshot, status: SaveStatus, previous: StoreSnapshot) => void;

interface Options {
  store: LibraryStore;
  clientId: string;
  remote?: LibraryRemote;
  onStatus?: (status: SaveStatus) => void;
}

/** どの読み込み経路でも、画面に反映する版と送信対象を一緒に判定する。 */
export function createSaveDisplay(options: Options, current: () => Session | undefined) {
  const { store, clientId, remote, onStatus } = options;
  const listeners = new Set<Listener>();

  function active(session: Session) {
    return current() === session && !session.suspended && !session.journal.failed();
  }

  function report(session: Session, view: StoreSnapshot, automatic = false,
    shared = session.journal.partition()?.current ?? view.shared ?? view) {
    if (session.journal.failed()) return;
    session.journal.install(view);
    session.reported = session.journal.partition()?.version ?? 0;
    session.reportedShared = shared;
    session.snapshot = view;
    if (session.suspended) return;
    const mode = automatic ? 'automatic' : 'idle';
    const state = deriveSaveState(view, mode, shared,
      session.sending, !!session.automatic);
    onStatus?.(state.status);
    if (state.shouldUpload) void schedule(session);
    return state.status;
  }

  async function adopt(session: Session, result: StoreSnapshot, automatic: boolean,
    changeId?: string) {
    const { journal } = session;
    journal.record(result);
    await journal.refresh();
    const view = journal.adopt(result, changeId);
    if (current() !== session) return session.snapshot;
    const latest = journal.observed();
    report(session, view, automatic, journal.partition()?.current ?? latest?.shared ?? latest);
    return view;
  }

  // 通知は履歴を進めるだけで、別画面での復旧によってこの画面の入力を置き換えない。
  async function finish(session: Session, notified: boolean) {
    if (!active(session)) return false;
    try {
      await session.journal.refresh();
    } catch {
      return false;
    }
    publishObservation(session, notified);
    return active(session);
  }

  function publishObservation(session: Session, notified = true) {
    if (!active(session)) return;
    const { journal } = session;
    const partition = journal.partition();
    const latest = journal.observed();
    const shared = partition?.current ?? latest?.shared ?? latest;
    if (!shared) return;
    const unchanged = partition ? session.reported === (partition.version ?? 0)
      : matchesRecord(session.reportedShared, shared);
    if (notified && unchanged) return;
    const previous = session.snapshot;
    const waiting = [...previous.unresolvedIds ?? [], ...previous.imagePendingIds ?? []];
    const resolved = waiting.some(id => !shared.unresolvedIds?.includes(id)
      && !shared.imagePendingIds?.includes(id));
    if (resolved && !session.recovering && shared.recoveryVersion === previous.recoveryVersion) {
      const view = partition ? readPartitionView(partition, clientId) : latest ?? shared;
      const next = journal.select(view);
      journal.remember(next, partition?.version);
      const status = report(session, next);
      if (status) for (const listener of listeners) listener(next, status, previous);
    } else {
      report(session, previous, false, shared);
    }
  }

  async function catchUp(notified = false) {
    const session = current();
    return session ? finish(session, notified) : false;
  }

  function subscribe(listener: Listener) {
    listeners.add(listener);
    const stop = store.watchReceipts?.(() => { void catchUp(true); });
    void catchUp(true);
    return () => {
      listeners.delete(listener);
      stop?.();
    };
  }

  async function upload(session: Session, shouldRetry: boolean) {
    let dispatched = false;
    const { owner } = session.snapshot;
    if (!remote || owner === null || !active(session)) return false;
    try {
      await uploadPending(store, remote, owner, clientId, shouldRetry, () => active(session),
        (shared, id) => {
          dispatched = true;
          session.sending = id;
          report(session, session.snapshot, false, shared);
        }, session.journal);
    } finally {
      session.sending = undefined;
      if (!shouldRetry) session.automatic = (session.automatic ?? 1) - 1;
    }
    await finish(session, false);
    return dispatched;
  }

  function schedule(session: Session, shouldRetry = false) {
    if (!shouldRetry) session.automatic = (session.automatic ?? 0) + 1;
    const result = session.uploads.then(() => upload(session, shouldRetry))
      .catch(async () => {
        if (active(session)) await catchUp();
        return false;
      });
    session.uploads = result.then(() => undefined);
    return result;
  }

  return { report, adopt, subscribe, schedule, catchUp, publishObservation };
}
