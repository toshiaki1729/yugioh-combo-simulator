import { deriveSaveState, type SaveStatus } from './saveStatus';
import { uploadPending } from './remoteChanges';
import type { LibraryStore, StoreSnapshot } from './store';
import type { LibraryRemote } from './sync';

/** 入力の版が変わったら、前の表示に対する読み取り結果を使わない。 */
export interface Session {
  snapshot: StoreSnapshot;
  shared?: StoreSnapshot;
  isMemoryOnly: boolean;
  suspended?: boolean;
  recovering?: boolean;
  uploads: Promise<void>;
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
    return current() === session && !session.suspended && !session.isMemoryOnly;
  }

  function report(session: Session, view: StoreSnapshot, automatic = false,
    shared = view.shared ?? view) {
    session.shared = shared;
    session.snapshot = view;
    if (session.suspended) return;
    const mode = automatic ? 'automatic' : 'idle';
    const state = deriveSaveState(view, session.isMemoryOnly ? 'memoryOnly' : mode, shared);
    onStatus?.(state.status);
    if (state.shouldUpload) void schedule(session);
    return state.status;
  }

  async function finish(session: Session, receiptsOnly: boolean) {
    const previous = session.snapshot;
    const waiting = previous.unresolvedIds ?? [];
    if (!active(session) || session.recovering) return;
    const view = await store.read(previous.owner, clientId);
    if (!active(session) || session.recovering || previous !== session.snapshot) return;
    const resolved = waiting.some(id => !view.unresolvedIds?.includes(id));
    if (resolved && view.recoveryVersion === previous.recoveryVersion) {
      const status = report(session, view);
      if (status) for (const listener of listeners) listener(view, status, previous);
    } else if (!receiptsOnly || previous.pending.some(row => view.settled?.[row.id])) {
      // 別のタブが復旧した場合、この画面がまだ表示している値に対する結果を伝える。
      session.shared = view.shared ?? view;
      onStatus?.(deriveSaveState(previous, 'idle', session.shared).status);
    }
  }

  function checkReceipts(notified = false) {
    const session = current();
    if (!session || !listeners.size) return;
    const displayed = session.snapshot;
    if (!displayed.unresolvedIds?.length && !(notified && displayed.pending.length)) return;
    void finish(session, true).catch(() => unavailable(session, displayed));
  }

  function subscribe(listener: Listener) {
    listeners.add(listener);
    const stop = store.watchReceipts?.(() => checkReceipts(true));
    checkReceipts();
    return () => {
      listeners.delete(listener);
      stop?.();
    };
  }

  function unavailable(session: Session, displayed: StoreSnapshot) {
    if (active(session) && session.snapshot === displayed) {
      onStatus?.(deriveSaveState(displayed, 'unavailable', session.shared).status);
    }
  }

  async function upload(session: Session, shouldRetry: boolean) {
    const { owner } = session.snapshot;
    if (!remote || owner === null || !active(session)) return;
    await uploadPending(store, remote, owner, clientId, shouldRetry, () => active(session),
      shared => onStatus?.(deriveSaveState(session.snapshot, 'sending', shared).status));
    await finish(session, false);
  }

  function schedule(session: Session, shouldRetry = false) {
    const displayed = session.snapshot;
    session.uploads = session.uploads.then(() => upload(session, shouldRetry))
      .catch(() => unavailable(session, displayed));
    return session.uploads;
  }

  return { report, subscribe, schedule, checkReceipts };
}
