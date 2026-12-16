import { useEffect, useMemo, useState } from 'react';
import {
  readLibrary, type LibraryRemote, type LibraryStore, type ReadLibrary, type StoreSnapshot,
} from '../../library';
import { createIndexedDbStore } from '../../storage/indexedDbStore';
import { editorMessages } from '../editorMessages';
import { viewerMessages as words } from './viewerMessages';

/** 閲覧画面で読んだライブラリ。notices は、どこから読んだかの説明。 */
export type ViewerData =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; library: ReadLibrary; notices: string[]; local?: StoreSnapshot };

interface Source {
  store: LibraryStore;
  remote?: LibraryRemote;
  owner: string | null;
  clientId: string;
}

async function readLocal({ store, owner, clientId }: Source) {
  try {
    return await store.read(owner, clientId);
  } catch {
    return undefined;
  }
}

// 読み取りだけを行う。端末の区画にもサーバーにも書き込まず、送信待ちの変更も送らない。
async function loadViewerData(source: Source): Promise<ViewerData> {
  const { owner, remote } = source;
  const local = await readLocal(source);
  if (owner !== null && remote?.read) {
    const result = await remote.read(owner)
      .catch(() => ({ kind: 'failed', code: 'offline' } as const));
    if (result.kind === 'loaded') {
      const notices = [words.server];
      if (local?.pending.length) notices.push(words.localPending);
      return { kind: 'ready', library: readLibrary(result.image.records), notices, local };
    }
    if (!local) return { kind: 'failed' };
    const reason = editorMessages.reasons[result.code];
    return { kind: 'ready', library: readLibrary(local.records), local,
      notices: [words.serverFailed(reason)] };
  }
  if (!local) return { kind: 'failed' };
  const notice = owner === null ? editorMessages.localOnly : words.local;
  return { kind: 'ready', library: readLibrary(local.records), notices: [notice], local };
}

/** 閲覧画面が読む保存先。渡されなければ、このブラウザの保存先を開き、閉じるときに接続を切る。 */
export function useViewerStore(store?: LibraryStore) {
  const opened = useMemo(() => (store ? undefined : createIndexedDbStore()), [store]);
  // 閉じた後に読み取っても、接続は開き直される。
  useEffect(() => () => { void opened?.close().catch(() => undefined); }, [opened]);
  return store ?? opened!;
}

/** ログインしていればサーバーの保存内容を、読めなければこのブラウザの内容を読む。 */
export function useViewerLibrary(source: Source) {
  const { store, remote, owner, clientId } = source;
  const [data, setData] = useState<ViewerData>({ kind: 'loading' });
  useEffect(() => {
    let isActive = true;
    setData({ kind: 'loading' });
    void loadViewerData({ store, remote, owner, clientId }).then(next => {
      if (isActive) setData(next);
    }, () => {
      if (isActive) setData({ kind: 'failed' });
    });
    return () => { isActive = false; };
  }, [store, remote, owner, clientId]);
  return data;
}
