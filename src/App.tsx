import { useState, useSyncExternalStore } from 'react';
import type { FirebaseAccess } from './storage/firebaseAccess';
import { editorMessages } from './ui/editorMessages';
import { loadCardDb } from './carddb/loadCardDb';
import { loadAuthoredCatalog } from './catalog/loadAuthoredCatalog';
import type { RandomSource } from './core';
import type { CardSearchProps } from './ui/cards/CardSearch';
import { createEditorTabState, type EditorTabState } from './ui/editorTab';
import { EditorWorkspace, type EditorStorageProps } from './ui/EditorWorkspace';
import { Viewer } from './ui/viewer/Viewer';
import { ViewerBoundary } from './ui/viewer/ViewerBoundary';
import { viewerMessages } from './ui/viewer/viewerMessages';
import './App.css';

const APP_NAME = "展開ルート精査ツール";
const APP_DESCRIPTION = "知っている遊戯王の先攻展開を一手ずつ入力し、手札誘発をどこで受けると何を失うかを比べられるツールです。";
const CARD_DATA_URL = 'https://github.com/DawnbrandBots/yaml-yugi';
const CARD_TEXT_NOTICE =
  'カードテキスト © Studio Dice/SHUEISHA, TV TOKYO, KONAMI。本アプリは非公式のファンメイドツールです。';
const VERSION_PATTERN = /^v\d+\.\d+\.\d+(?:\+\d+)?$/u;

/** 編集画面か、読むだけの閲覧画面か。 */
export type AppMode = 'editor' | 'viewer';

/** この幅より狭い画面（スマートフォン）では、閲覧画面から開く。 */
export const VIEWER_WIDTH = 768;

/** 読み込み処理と初手の乱数。省けば本番のものを使う。initialMode を省くと画面の幅で決める。 */
export type AppProps = Partial<CardSearchProps> & EditorStorageProps & {
  random?: RandomSource;
  auth?: FirebaseAccess;
  initialMode?: AppMode;
};

type WorkspaceProps = Omit<AppProps, 'initialMode'> & CardSearchProps & {
  mode: AppMode;
  tabState: EditorTabState;
  isRestoring?: boolean;
};

// 閲覧画面では編集画面を外す。自動保存と送信の処理は、編集画面と一緒にだけ動く。
function Workspace({ mode, tabState, ...props }: WorkspaceProps) {
  if (mode === 'editor') return <EditorWorkspace {...props} tabState={tabState} />;
  if (props.isRestoring) return <p role="status">{editorMessages.loading}</p>;
  return (
    <ViewerBoundary>
      <Viewer {...props} owner={props.owner ?? null} tabState={tabState} />
    </ViewerBoundary>
  );
}

function AccountWorkspace({ auth, ...props }: WorkspaceProps & { auth: FirebaseAccess }) {
  const state = useSyncExternalStore(auth.subscribe, auth.getSnapshot);
  return (
    <>
      {state.kind === 'failed' && <p role="alert">{editorMessages.authFailed}</p>}
      {state.kind === 'account' && state.hasRedirectError && (
        <p role="alert">{editorMessages.redirectFailed}</p>
      )}
      <Workspace {...props} auth={auth} owner={state.owner} remote={state.remote}
        isRestoring={state.kind === 'restoring'} />
    </>
  );
}

function subscribeNothing() {
  return () => undefined;
}

// ログインの画面へ移る準備の間は、画面を切り替えない。
function ModeSwitch({ mode, auth, onChange }: {
  mode: AppMode; auth?: FirebaseAccess; onChange: (mode: AppMode) => void;
}) {
  const redirect = useSyncExternalStore(auth?.subscribe ?? subscribeNothing,
    () => auth?.getSnapshot().redirect);
  const next = mode === 'viewer' ? 'editor' : 'viewer';
  return (
    <button type="button" disabled={redirect === 'preparing'} onClick={() => onChange(next)}>
      {mode === 'viewer' ? viewerMessages.openEditor : viewerMessages.openViewer}
    </button>
  );
}

function getInitialMode(initialMode: AppMode | undefined): AppMode {
  return initialMode ?? (window.innerWidth < VIEWER_WIDTH ? 'viewer' : 'editor');
}

/** アプリ全体の枠（見出し・本文・フッター）を描く。読み込み処理と乱数はテストで差し替えられる。 */
export default function App({
  loadCards = loadCardDb, loadAuthored = loadAuthoredCatalog, random, auth, initialMode,
  ...storage
}: AppProps) {
  const [mode, setMode] = useState(() => getInitialMode(initialMode));
  // 編集画面を外している間も、書き込み中の入力と控えはページを閉じるまで保つ。
  const [tabState] = useState(createEditorTabState);
  const workspace = { ...storage, loadCards, loadAuthored, random, mode, tabState };
  const version = getAppVersion(import.meta.env.VITE_APP_VERSION);
  const sourceUrl = getSourceUrl(import.meta.env.VITE_SOURCE_URL);
  return (
    <div className="App">
      <header className="App-header">
        <h1>{APP_NAME}</h1>
        <ModeSwitch mode={mode} auth={auth} onChange={setMode} />
      </header>
      <main className="App-main">
        <p>{APP_DESCRIPTION}</p>
        {auth ? <AccountWorkspace {...workspace} auth={auth} /> : <Workspace {...workspace} />}
      </main>
      <footer className="App-footer">
        <p>
          カードデータ: <a href={CARD_DATA_URL}>yaml-yugi</a>（AGPL-3.0）。
          {CARD_TEXT_NOTICE}
        </p>
        {version && <p>バージョン: {version}</p>}
        <p>{sourceUrl
          ? <a href={sourceUrl}>本アプリのソースコード（AGPL-3.0-or-later）</a>
          : '本アプリのライセンス: AGPL-3.0-or-later'}</p>
      </footer>
    </div>
  );
}

function getAppVersion(value: string | undefined): string | undefined {
  return value && VERSION_PATTERN.test(value) ? value : undefined;
}

function getSourceUrl(value: string | undefined): string | undefined {
  return value?.startsWith('https://') ? value : undefined;
}
