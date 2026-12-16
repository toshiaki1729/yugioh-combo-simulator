import { useMemo } from 'react';
import { createCardDb } from '../../carddb';
import type { LibraryRemote, LibraryStore } from '../../library';
import { getLocalFailure } from '../../library/localFailure';
import type { FirebaseAccess } from '../../storage/firebaseAccess';
import type { CardSearchProps } from '../cards/CardSearch';
import { useCardDb } from '../cards/useCardDb';
import { editorMessages } from '../editorMessages';
import type { EditorTabState } from '../editorTab';
import { readClientId } from '../save/readClientId';
import { SessionButton } from '../save/SessionButton';
import { useViewerLibrary, useViewerStore, type ViewerData } from './useViewerLibrary';
import { ViewerPages } from './ViewerPages';
import '../route/RouteSection.css';
import '../goals/GoalSection.css';
import './Viewer.css';

/** 閲覧画面が受け取るもの。tabState は編集画面と共有し、閲覧中も控えを保つ。 */
export interface ViewerProps extends CardSearchProps {
  store?: LibraryStore;
  remote?: LibraryRemote;
  owner: string | null;
  clientId?: string;
  auth?: FirebaseAccess;
  tabState: EditorTabState;
}

// カードデータを読めなくても、保存したルートの定義で記録は読める。
const emptyCardDb = createCardDb({ version: 1, generatedAt: '', cards: [] });

function Account({ auth, store, owner, tabState, data }: Pick<ViewerProps, 'store' | 'owner'
  | 'tabState'> & { auth: FirebaseAccess; store: LibraryStore; data: ViewerData }) {
  const { memoryOnly } = tabState;
  const tab = useMemo(() => ({ owner, memoryOnly, isCheckingSignOut: false }),
    [owner, memoryOnly]);
  const local = data.kind === 'ready' ? data.local : undefined;
  // 保存できなくなった利用者のログアウトは、編集画面と同じく常に確認する。
  const snapshot = useMemo(() => (local && !getLocalFailure(memoryOnly, owner)
    ? { current: local } : undefined), [local, memoryOnly, owner]);
  return <SessionButton auth={auth} store={store} snapshot={snapshot} tab={tab} />;
}

/**
 * 保存したデッキとルートを読むだけで表示する。編集画面の自動保存と送信の処理は持たず、
 * 端末の保存先にもサーバーにも書き込まない。ログインは編集画面と同じ FirebaseAccess を使う。
 */
export function Viewer(props: ViewerProps) {
  const { owner, tabState, loadCards, loadAuthored, auth } = props;
  const store = useViewerStore(props.store);
  const clientId = props.clientId ?? (tabState.clientId.current ??= readClientId());
  const data = useViewerLibrary({ store, remote: props.remote, owner, clientId });
  const load = useCardDb(loadCards);
  const authored = useMemo(() => loadAuthored(), [loadAuthored]);
  const cardDb = load.status === 'ready' ? load.cardDb : emptyCardDb;
  return (
    <div className="Viewer">
      <div className="Viewer-status" role="status">
        {data.kind === 'ready' && data.notices.map(notice => <p key={notice}>{notice}</p>)}
        {(data.kind === 'loading' || load.status === 'loading') && (
          <p>{editorMessages.loading}</p>
        )}
      </div>
      {/* 利用者が替わったら、前の利用者のログアウトの確認を残さない。 */}
      {auth && <Account key={JSON.stringify(['account', owner])} auth={auth} store={store}
        owner={owner} tabState={tabState} data={data} />}
      {data.kind === 'failed' && <p role="alert">{editorMessages.readFailed}</p>}
      {load.status === 'failed' && <p role="alert">{load.reason}</p>}
      {data.kind === 'ready' && load.status !== 'loading' && (
        <ViewerPages key={JSON.stringify(['pages', owner])} library={data.library} cardDb={cardDb}
          authored={authored} />
      )}
    </div>
  );
}
