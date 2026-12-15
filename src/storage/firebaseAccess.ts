import type { LibraryRemote, LibraryStore, StoreSnapshot } from '../library';
import type { connectFirebase } from './firebaseSession';

/** 公開用のウェブ設定だけを受け取る。 */
export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

/** SDK に依存しない画面の購読値。 */
export type AccountState =
  | { kind: 'restoring' | 'failed' | 'guest'; owner: null; remote?: undefined }
  | { kind: 'account'; owner: string; remote: LibraryRemote; hasRedirectError?: boolean };

/** 一部だけ設定した場合も、ログインは提供しない。 */
export function readFirebaseConfig(env: Readonly<Record<string, string | undefined>>):
  FirebaseConfig | undefined {
  const apiKey = env.VITE_FIREBASE_API_KEY;
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN;
  const projectId = env.VITE_FIREBASE_PROJECT_ID;
  const appId = env.VITE_FIREBASE_APP_ID;
  if (apiKey && authDomain && projectId && appId) return { apiKey, authDomain, projectId, appId };
}

/** ログインの失敗と、未保存のときの確認待ちを区別する。 */
export type AuthResult = 'ok' | 'failed' | 'confirmation-required';

type Session = ReturnType<typeof connectFirebase>;
const PHONE_WIDTH = 768;

/** 未ログインの初回表示では SDK を読み込まない。保存する目印には利用者情報を含めない。 */
export function createFirebaseAccess(config: FirebaseConfig, storage?: Storage) {
  const marker = `combo-firebase:${config.appId}`;
  const listeners = new Set<() => void>();
  let state: AccountState = { kind: 'guest', owner: null };
  let loading: Promise<Session> | undefined;

  function update(next: AccountState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function remember(value?: string) {
    try {
      const target = storage ?? window.localStorage;
      if (value) target.setItem(marker, value);
      else target.removeItem(marker);
      return true;
    } catch {
      // 目印を書けなくても、利用者の切り替えは必ず画面に伝える。
      return false;
    }
  }

  function connect() {
    loading ??= import('./firebaseSession').then(({ connectFirebase }) =>
      connectFirebase(config, next => {
        remember(next.owner ? 'account' : undefined);
        update(next);
      })).catch(error => {
        loading = undefined;
        throw error;
      });
    return loading;
  }

  async function restore() {
    try {
      if (!(storage ?? window.localStorage).getItem(marker)) return;
      state = { kind: 'restoring', owner: null };
      const session = await connect();
      await session.restore();
    } catch {
      // リダイレクトの結果を取得できなくても、認証済みの利用者は変えない。
      if (state.kind === 'account') update({ ...state, hasRedirectError: true });
      else update({ kind: 'failed', owner: null });
    }
  }

  async function signIn(width = window.innerWidth): Promise<AuthResult> {
    try {
      const session = await connect();
      await session.ready;
      const redirect = width < PHONE_WIDTH;
      if (redirect && !remember('redirect')) return 'failed';
      await session.signIn(redirect);
      return 'ok';
    } catch {
      if (!state.owner) remember();
      return 'failed';
    }
  }

  async function signOut(store: LibraryStore, displayed: StoreSnapshot,
    confirmed = false): Promise<AuthResult> {
    const { owner } = state;
    if (!owner || owner !== displayed.owner) return 'failed';
    if (!confirmed) {
      let current: StoreSnapshot;
      try {
        current = await store.readShared(owner);
      } catch {
        return 'confirmation-required';
      }
      const hasPending = current.pending.length > 0 || displayed.conflict
        || displayed.pending.some(change =>
          change.entries.some(({ key }) => current.revisions[key] !== displayed.revisions[key]));
      if (hasPending) return 'confirmation-required';
    }
    try {
      const session = await connect();
      if (owner !== state.owner) return 'failed';
      await session.signOut();
      return 'ok';
    } catch {
      return 'failed';
    }
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  void restore();
  return { signIn, signOut, subscribe, getSnapshot: () => state };
}

/** ログインと利用者の切り替えを、テストや閲覧画面でも同じ境界で扱う。 */
export type FirebaseAccess = ReturnType<typeof createFirebaseAccess>;
