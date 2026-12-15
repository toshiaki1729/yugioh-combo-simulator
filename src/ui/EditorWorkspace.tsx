import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import {
  createLibraryClient, updateLibraryWarnings, type LibraryRemote, type LibraryStore,
  type SaveStatus, type StoreSnapshot,
} from '../library';
import { refuseDamagedRoute } from '../moves';
import type { FirebaseAccess } from '../storage/firebaseAccess';
import { createIndexedDbStore } from '../storage/indexedDbStore';
import type { CardSearchProps } from './cards/CardSearch';
import { useCardDb, type CardDbLoadState } from './cards/useCardDb';
import { DeckWorkspace, type DeckWorkspaceProps } from './deck/DeckWorkspace';
import { getDeckWarnings, type WarningWorkspace } from './deck/warningWorkspace';
import { EditorControls } from './EditorControls';
import { ImportLibrary } from './library/ImportLibrary';
import { createAccountLibrary, type AccountLibrary } from './save/accountLibrary';
import { Disclosure } from './save/Disclosure';
import { EditorBoundary, EmergencyExport } from './save/EditorBoundary';
import { SaveNotice } from './save/SaveNotice';
import { SessionButton } from './save/SessionButton';
import { editorMessages as words } from './editorMessages';
import { changeEditorPage, getWarningWorkspace } from './editorPage';
import { DamagedRouteSection } from './route/DamagedRouteSection';
import { useEditorPage, type EditorQueue } from './useEditorPage';

/** 未ログインのときは owner を省略する。 */
export interface EditorStorageProps {
  store?: LibraryStore;
  remote?: LibraryRemote;
  owner?: string | null;
  clientId?: string;
}

/** 画面で使うデータと識別子の発行元は差し替えられる。 */
export interface EditorWorkspaceProps extends CardSearchProps, EditorStorageProps,
  Pick<DeckWorkspaceProps, 'random' | 'createDeckId'> {
  createEnvironmentId?: () => string;
  auth?: FirebaseAccess;
  isRestoring?: boolean;
}

function createId() {
  return crypto.randomUUID();
}

function readClientId() {
  const key = 'combo-simulator-client';
  const previous = sessionStorage.getItem(key);
  // 複製元のタブの sessionStorage を引き継ぐのは、再読み込みのときだけにする。
  const navigation = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming;
  if (previous && navigation?.type === 'reload') return previous;
  const id = createId();
  sessionStorage.setItem(key, id);
  return id;
}

interface Session {
  snapshot: { current: StoreSnapshot };
  client: ReturnType<typeof createLibraryClient>;
  queue: EditorQueue;
  storage: LibraryStore;
  account?: AccountLibrary;
  initialGuest?: StoreSnapshot;
  initialProblem?: string;
}

interface LoadedProps extends EditorWorkspaceProps, Session {
  load: CardDbLoadState;
  status: SaveStatus;
  isMemoryOnly: boolean;
}

function blockInput(event: SyntheticEvent) {
  event.preventDefault();
  event.stopPropagation();
}

function LoadedEditor({ snapshot, load, loadAuthored, random, client, queue, status, auth,
  account, initialGuest, initialProblem, storage, isMemoryOnly,
  createDeckId = createId, createEnvironmentId = createId }: LoadedProps) {
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  const editor = useEditorPage({ snapshot, createDeckId, client, queue, cardDb });
  const openingHeading = useRef<HTMLHeadingElement>(null);
  const { page, current, submit } = editor;
  const { state, selected, library, selection } = page;
  const warnings = useMemo(() => getWarningWorkspace(library), [library]);
  async function changeWarnings(workspace: WarningWorkspace) {
    if (!editor.isCurrent()) return { problem: words.stale, hasReopened: true };
    const changed = updateLibraryWarnings(library, workspace);
    const problem = await submit({ ok: true, value: { ...page, library: changed } });
    return { problem, hasReopened: current.current.library !== changed };
  }
  const change: DeckWorkspaceProps['onChange'] = apply => {
    const active = current.current;
    if (!active.state || !editor.isCurrent()) return;
    if (active.selected !== selected || selection.routeId !== active.selection.routeId) {
      return editor.report(words.stale);
    }
    const next = apply(active.state);
    if (next !== active.state) submit(changeEditorPage(active, next, cardDb));
  };
  const lockReason = selected && refuseDamagedRoute(selected.book)?.diagnostic.reason;
  const block = editor.recovering ? blockInput : undefined;
  return (
    <>
      <SaveNotice editor={editor} status={status} client={client}>
        {account && !isMemoryOnly && (
          <Disclosure editor={editor} account={account} initialGuest={initialGuest}
            initialProblem={initialProblem} />
        )}
        {auth && <SessionButton auth={auth} store={storage} snapshot={snapshot}
          isMemoryOnly={isMemoryOnly} disabled={editor.writing || editor.recovering} />}
      </SaveNotice>
      <fieldset className="EditorWorkspace-fields" disabled={editor.recovering}
        key={editor.snapshot.current.recoveryVersion} role="presentation"
        onClickCapture={block} onKeyDownCapture={block} onChangeCapture={block}>
        <EditorControls editor={editor} cardDb={cardDb} createDeckId={createDeckId}
          openingHeading={openingHeading}>
          <ImportLibrary editor={editor} cardDb={cardDb} />
        </EditorControls>
        {state && (
          <DeckWorkspace key={state.draft.deckId} state={state} onChange={change} load={load}
            loadAuthored={loadAuthored} random={random} lockReason={lockReason}
            routeId={selection.routeId} openingHeading={openingHeading}
            warnings={{ workspace: warnings, onChange: changeWarnings, createEnvironmentId }} />
        )}
        {selected?.book.damage && cardDb && (
          <DamagedRouteSection key={selected.id} route={selected}
            branchId={selection.branchId} cardDb={cardDb}
            warned={getDeckWarnings(warnings, selected.book.deck.deckId)}
            onSelectBranch={branchId => submit({ ok: true,
              value: { ...page, selection: { ...selection, branchId } } })} />
        )}
      </fieldset>
    </>
  );
}

interface OwnerProps extends EditorWorkspaceProps {
  getClientId: () => string;
  pending: Map<string | null, Promise<void>>;
  memoryOnly: Map<string | null, StoreSnapshot>;
}

function useOwnerSession(props: OwnerProps) {
  const { owner = null, store, remote, getClientId, pending, memoryOnly, auth } = props;
  const [status, setStatus] = useState<SaveStatus>({ kind: 'localOnly' });
  const [loaded, setLoaded] = useState<Session & EditorStorageProps | 'failed'>();
  useEffect(() => {
    const local = store ? undefined : createIndexedDbStore();
    const queue = { isActive: true, current: pending.get(owner) ?? Promise.resolve() };
    let client: LoadedProps['client'] | undefined;
    async function start() {
      await queue.current;
      if (!queue.isActive) return;
      const storage = store ?? local!;
      const clientId = getClientId();
      client = createLibraryClient({ store: storage, remote, memoryOnly,
        clientId, createChangeId: createId, onStatus: setStatus });
      const initial = await client.open(owner);
      const snapshot = { current: initial };
      const session: Session = { snapshot, client, storage, queue };
      if (auth && remote && owner && !memoryOnly.has(owner) && queue.isActive) {
        session.account = createAccountLibrary({ client, store: storage, remote, clientId,
          pending, memoryOnly, isActive: () => queue.isActive });
        if (initial.consent) {
          const result = await session.account.prepare(initial);
          snapshot.current = result.snapshot;
          session.initialProblem = result.problem;
          session.initialGuest = result.guest;
        }
      }
      if (queue.isActive) setLoaded({ ...session, store, remote });
    }
    void start().catch(() => { if (queue.isActive) setLoaded('failed'); });
    return () => {
      queue.isActive = false;
      // 送信は直ちに止める。受け付けた入力は元の利用者の区画に書き終えてから閉じる。
      client?.suspendPublication();
      pending.set(owner, queue.current);
      void queue.current.finally(() => {
        if (pending.get(owner) === queue.current) pending.delete(owner);
        client?.close();
        void local?.close().catch(() => undefined);
      });
    };
  }, [owner, store, remote, getClientId, pending, memoryOnly, auth]);
  return { loaded, status };
}

function OwnerEditor(props: OwnerProps) {
  const { owner = null, store, remote, memoryOnly, auth } = props;
  const load = useCardDb(props.loadCards);
  const { loaded, status } = useOwnerSession(props);
  if (loaded === 'failed') return <p role="alert">{words.readFailed}</p>;
  if (!loaded || loaded.store !== store || loaded.remote !== remote) {
    return <p role="status">{words.loading}</p>;
  }
  const recovery = { snapshot: loaded.snapshot, queue: loaded.queue,
    isMemoryOnly: memoryOnly.has(owner) };
  if (loaded.snapshot.current.selection.routeId && load.status !== 'ready') {
    return (
      <>
        <EmergencyExport {...recovery} />
        {auth && <SessionButton auth={auth} store={loaded.storage} {...recovery} />}
        {load.status === 'failed'
          ? <p role="alert">{load.reason}</p>
          : <p>{words.loading}</p>}
      </>
    );
  }
  return (
    <EditorBoundary {...recovery}>
      <LoadedEditor {...props} {...loaded} load={load} status={status}
        isMemoryOnly={recovery.isMemoryOnly} />
    </EditorBoundary>
  );
}

/** 戻ってきた利用者には、切り替える直前の入力も読み込んでから画面を開く。 */
export function EditorWorkspace(props: EditorWorkspaceProps) {
  const tab = useRef<string>();
  const pending = useMemo(() => new Map<string | null, Promise<void>>(), []);
  const memoryOnly = useMemo(() => new Map<string | null, StoreSnapshot>(), []);
  const getClientId = useMemo(() => () => props.clientId ?? (tab.current ??= readClientId()),
    [props.clientId]);
  if (props.isRestoring) return <p role="status">{words.loading}</p>;
  const key = JSON.stringify([props.owner ?? null, props.clientId]);
  return <OwnerEditor key={key} {...props} getClientId={getClientId}
    pending={pending} memoryOnly={memoryOnly} />;
}
