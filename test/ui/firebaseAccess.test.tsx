import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { createMemoryStore, parseLibraryExport, readLibrary } from '../../src/library';
import { createFirebaseAccess, readFirebaseConfig } from '../../src/storage/firebaseAccess';
import { editorMessages } from '../../src/ui/editorMessages';
import { accountMessages } from '../../src/ui/save/accountMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from '../library/adoptionScene';
import { makeRecords } from '../library/syncScene';
import { tabToField, tabUntil } from '../routeScreen';

type User = { uid: string } | null;
const sdk = vi.hoisted(() => ({
  auth: { currentUser: null as User },
  start: vi.fn(), observe: vi.fn<(user: User) => void>(),
  initial: vi.fn((notify: (user: User) => void, user: User) => notify(user)),
  popup: vi.fn(), redirect: vi.fn(), result: vi.fn(), logout: vi.fn(),
  authEmulator: vi.fn(), database: vi.fn(), firestoreEmulator: vi.fn(),
}));

vi.mock('firebase/app', () => ({ initializeApp: sdk.start }));
vi.mock('firebase/auth', () => ({
  getAuth: () => sdk.auth,
  GoogleAuthProvider: class { providerId = 'google.com'; },
  connectAuthEmulator: sdk.authEmulator,
  onAuthStateChanged: (_: unknown, notify: (user: User) => void) => {
    sdk.observe.mockImplementation(notify);
    sdk.initial(notify, sdk.auth.currentUser);
  },
  getRedirectResult: sdk.result, signInWithPopup: sdk.popup,
  signInWithRedirect: sdk.redirect, signOut: sdk.logout,
}));
vi.mock('firebase/firestore/lite', () => ({
  getFirestore: sdk.database, connectFirestoreEmulator: sdk.firestoreEmulator,
  setLogLevel: vi.fn(),
}));

const config = { projectId: 'demo-combo', appId: 'demo-app', authDomain: 'demo-combo.web.app',
  apiKey: 'demo' };

function changeUser(user: User) {
  sdk.auth.currentUser = user;
  sdk.observe(user);
}

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.clearAllMocks();
  sdk.auth.currentUser = null;
});

it('requires all four public build variables and keeps a signed-out startup SDK-free', async () => {
  const env = {
    VITE_FIREBASE_API_KEY: config.apiKey, VITE_FIREBASE_APP_ID: config.appId,
    VITE_FIREBASE_AUTH_DOMAIN: config.authDomain, VITE_FIREBASE_PROJECT_ID: config.projectId,
  };
  expect(readFirebaseConfig(env)).toEqual(config);
  for (const key of Object.keys(env)) {
    expect(readFirebaseConfig({ ...env, [key]: '' })).toBeUndefined();
  }
  expect(readFirebaseConfig({})).toBeUndefined();
  const access = createFirebaseAccess(config);
  expect(access.getSnapshot().kind).toBe('guest');
  expect(sdk.start).not.toHaveBeenCalled();
  expect(sdk.database).not.toHaveBeenCalled();
});

it.each([375, 1280])('uses Google and the hosting domain at %i px and restores only the SDK UID',
  async width => {
    const access = createFirebaseAccess(config);
    expect(await access.signIn(width)).toBe('ok');
    expect(sdk.start).toHaveBeenCalledWith(config);
    expect(sdk.popup).toHaveBeenCalledTimes(width === 1280 ? 1 : 0);
    expect(sdk.redirect).toHaveBeenCalledTimes(width === 375 ? 1 : 0);
    expect((width === 375 ? sdk.redirect : sdk.popup).mock.calls[0][1].providerId).toBe('google.com');
    expect(sdk.authEmulator).toHaveBeenCalledOnce();
    expect(sdk.firestoreEmulator).toHaveBeenCalledOnce();
    if (width === 1280) changeUser({ uid: 'A' });
    sdk.auth.currentUser = { uid: 'B' };
    const restored = createFirebaseAccess(config);
    expect(restored.getSnapshot().kind).toBe('restoring');
    await waitFor(() => expect(sdk.result).toHaveBeenCalledOnce());
    expect(restored.getSnapshot()).toMatchObject({ kind: 'account', owner: 'B' });
    expect(await restored.getSnapshot().remote?.read?.('A')).toEqual({ kind: 'failed', code: 'expired' });
  });

it('keeps the page open during narrow-screen sign-in when it holds recovery files', async () => {
  const access = createFirebaseAccess(config);
  expect(await access.signIn(375, true)).toBe('ok');
  expect(sdk.popup).toHaveBeenCalledOnce();
  expect(sdk.redirect).not.toHaveBeenCalled();
});

it('accepts confirmed sign-out without a snapshot only for the original owner', async () => {
  const store = createMemoryStore();
  const read = vi.spyOn(store, 'readShared');
  const access = createFirebaseAccess(config);
  await access.signIn(1280);
  changeUser({ uid: 'A' });
  expect(await access.signOut(store, { owner: 'A' })).toBe('confirmation-required');
  expect(await access.signOut(store, { owner: 'B' }, true)).toBe('failed');
  expect(sdk.logout).not.toHaveBeenCalled();
  sdk.logout.mockImplementationOnce(() => changeUser(null));
  expect(await access.signOut(store, { owner: 'A' }, true)).toBe('ok');
  expect(sdk.logout).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
  expect(access.getSnapshot().owner).toBeNull();
});

it('refuses sign-out until pending writes are confirmed and never signs out another owner', async () => {
  const store = createMemoryStore();
  const access = createFirebaseAccess(config);
  await access.signIn(1280);
  changeUser({ uid: 'A' });
  const first = await store.read('A', 'tab');
  const saved = await store.commit('A', 'tab', first, makeRecords().records, first.selection, 'x');
  expect(await access.signOut(store, first)).toBe('confirmation-required');
  expect(sdk.logout).not.toHaveBeenCalled();
  changeUser({ uid: 'B' });
  expect(await access.signOut(store, saved, true)).toBe('failed');
  expect(sdk.logout).not.toHaveBeenCalled();
  changeUser({ uid: 'A' });
  sdk.logout.mockImplementationOnce(() => changeUser(null));
  expect(await access.signOut(store, saved, true)).toBe('ok');
  expect(sdk.logout).toHaveBeenCalledOnce();
  expect(createFirebaseAccess(config).getSnapshot().kind).toBe('guest');
  expect((await store.readShared('A')).pending).toEqual(saved.pending);
});

it('requires confirmation then signs out the active UID even when the pending log is unreadable',
  async () => {
    const store = createMemoryStore();
    const displayed = await store.read('A', 'tab');
    const read = vi.spyOn(store, 'readShared').mockRejectedValue(new Error('unreadable'));
    const access = createFirebaseAccess(config);
    await access.signIn(1280);
    changeUser({ uid: 'A' });
    expect(await access.signOut(store, displayed)).toBe('confirmation-required');
    expect(sdk.logout).not.toHaveBeenCalled();
    changeUser({ uid: 'B' });
    expect(await access.signOut(store, displayed, true)).toBe('failed');
    expect(sdk.logout).not.toHaveBeenCalled();
    changeUser({ uid: 'A' });
    sdk.logout.mockImplementationOnce(() => changeUser(null));
    expect(await access.signOut(store, displayed, true)).toBe('ok');
    expect(read).toHaveBeenCalledOnce();
    expect(sdk.logout).toHaveBeenCalledOnce();
    expect(access.getSnapshot().kind).toBe('guest');
  });

function renderAccount(store = createMemoryStore()) {
  const read = vi.spyOn(store, 'read');
  const auth = createFirebaseAccess(config);
  // 狭い画面の既定は閲覧画面なので、編集画面のログインを確かめるときは編集画面から始める。
  render(<App auth={auth} store={store} clientId="tab" initialMode="editor"
    loadCards={async () => ({ ok: true, value: { version: 1, generatedAt: 'test', cards: [] } })}
    loadAuthored={() => ({ ok: true, value: { cards: [], evidence: [] } })} />);
  return { read, auth };
}

it.each(['before guest write failure', 'after guest write failure', 'without a guest edit'])(
  'T138 R3 #3: narrow sign-in with Firebase ready %s',
  async order => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const write = createGate();
    const ready = createGate();
    sdk.initial.mockImplementationOnce(notify => {
      void ready.paused.then(() => notify(null));
    });
    const commit = vi.spyOn(store, 'commit').mockImplementationOnce(async () => {
      await write.paused;
      throw new Error('storage');
    });
    const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('innerWidth', 375);
    try {
      renderAccount(store);
      await screen.findByText(accountMessages.signIn);
      await tabUntil(user, accountMessages.signIn);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(sdk.initial).toHaveBeenCalledOnce());
      expect(sdk.redirect).not.toHaveBeenCalled();
      if (order === 'without a guest edit') {
        await act(async () => ready.release());
        expect(sdk.redirect).toHaveBeenCalledOnce();
        expect(sdk.popup).not.toHaveBeenCalled();
        return;
      }
      vi.stubGlobal('innerWidth', 1280);
      await tabToField(user, 'すべてのカードを登録する');
      await user.keyboard('{ArrowRight}');
      expect(commit).toHaveBeenCalledOnce();
      expect(commit.mock.calls[0][0]).toBeNull();
      const accepted = commit.mock.calls[0][3];
      expect(readLibrary(accepted).decks[0].draft.registration).toBe('partial');
      if (order === 'before guest write failure') await act(async () => ready.release());
      await act(async () => write.release());
      await screen.findByText(editorMessages.memoryOnly);
      if (order === 'after guest write failure') await act(async () => ready.release());
      expect(sdk.redirect).not.toHaveBeenCalled();
      expect(sdk.popup).toHaveBeenCalledOnce();
      await tabUntil(user, editorMessages.export);
      await user.keyboard('{Enter}');
      expect(anchor).toHaveBeenCalledOnce();
      const text = await (url.mock.calls[0][0] as Blob).text();
      expect(valueOf(parseLibraryExport(text)).records).toEqual(accepted);
    } finally {
      write.release();
      ready.release();
      url.mockRestore();
      anchor.mockRestore();
      vi.unstubAllGlobals();
    }
  });

it('T138 R4 #1: healthy narrow redirect blocks admission from SDK entry until navigation',
  async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const commit = vi.spyOn(store, 'commit');
    const redirect = createGate();
    vi.stubGlobal('innerWidth', 375);
    try {
      renderAccount(store);
      const partial = await screen.findByRole('radio', { name: '一部のカードだけ登録する' });
      sdk.redirect.mockImplementationOnce(() => {
        // React が無効状態を描き直す前にも入力を受け付けない。
        partial.click();
        return redirect.paused;
      });
      await tabUntil(user, accountMessages.signIn);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(sdk.redirect).toHaveBeenCalledOnce());
      expect(sdk.popup).not.toHaveBeenCalled();
      expect(commit).not.toHaveBeenCalled();
      expect(screen.getByText(editorMessages.redirecting)).toHaveAttribute('role', 'status');
      await act(async () => redirect.release());
      expect(screen.queryByText(accountMessages.signInFailed)).toBeNull();
      expect(screen.getByText(editorMessages.redirecting)).toBeVisible();
      expect(partial).toBeDisabled();
      expect(commit).not.toHaveBeenCalled();
      expect((await store.readShared(null)).records).toEqual({});
    } finally {
      redirect.release();
      vi.unstubAllGlobals();
    }
  });

it('T138 R4 #1: a late restoration failure cannot unlock a newer redirect', async () => {
  const user = userEvent.setup();
  const store = createMemoryStore();
  const commit = vi.spyOn(store, 'commit');
  const restore = createGate();
  const redirect = createGate();
  vi.stubGlobal('innerWidth', 375);
  try {
    await createFirebaseAccess(config).signIn(375);
    sdk.redirect.mockClear();
    sdk.result.mockImplementationOnce(async () => {
      await restore.paused;
      throw new Error('previous redirect');
    });
    sdk.redirect.mockImplementationOnce(() => redirect.paused);
    renderAccount(store);
    const partial = await screen.findByRole('radio', { name: '一部のカードだけ登録する' });
    expect(sdk.result).toHaveBeenCalledOnce();
    await tabUntil(user, accountMessages.signIn);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sdk.redirect).toHaveBeenCalledOnce());
    await act(async () => restore.release());
    await user.click(partial);
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByText(editorMessages.redirecting)).toBeVisible();
    expect(partial).toBeDisabled();
  } finally {
    restore.release();
    redirect.release();
    vi.unstubAllGlobals();
  }
});

it.each(['healthy', 'failing'] as const)(
  'T138 R4 #1: SDK redirect preparation blocks guest edits with a %s local store',
  async storage => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const commit = vi.spyOn(store, 'commit');
    if (storage === 'failing') commit.mockRejectedValueOnce(new Error('storage'));
    const redirect = createGate();
    sdk.redirect.mockImplementationOnce(async () => {
      await redirect.paused;
      throw new Error('redirect failed');
    });
    vi.stubGlobal('innerWidth', 375);
    try {
      renderAccount(store);
      const partial = await screen.findByRole('radio', { name: '一部のカードだけ登録する' });
      await tabUntil(user, accountMessages.signIn);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(sdk.redirect).toHaveBeenCalledOnce());
      expect(sdk.popup).not.toHaveBeenCalled();
      await act(async () => changeUser(null));
      expect(screen.getByText(editorMessages.redirecting)).toHaveAttribute('role', 'status');
      vi.stubGlobal('innerWidth', 1280);
      await user.click(partial);
      expect(commit).not.toHaveBeenCalled();
      expect(partial).toBeDisabled();
      expect(partial).not.toBeChecked();
      expect(screen.queryByText(editorMessages.memoryOnly)).toBeNull();
      expect((await store.readShared(null)).records).toEqual({});

      await act(async () => redirect.release());
      expect(await screen.findByRole('alert')).toHaveTextContent(accountMessages.signInFailed);
      expect(screen.queryByText(editorMessages.redirecting)).toBeNull();
      expect(screen.getByRole('button', { name: accountMessages.signIn })).toBeEnabled();
      expect(partial).toBeEnabled();
      await tabToField(user, 'すべてのカードを登録する');
      await user.keyboard('{ArrowRight}');
      expect(commit).toHaveBeenCalledOnce();
      expect(commit.mock.calls[0][0]).toBeNull();
      if (storage === 'failing') {
        expect(await screen.findByText(editorMessages.memoryOnly)).toBeVisible();
        expect(screen.getByRole('button', { name: editorMessages.export })).toBeEnabled();
      } else {
        expect(partial).toBeChecked();
        expect((await store.readShared(null)).records).toEqual(commit.mock.calls[0][3]);
      }
    } finally {
      redirect.release();
      vi.unstubAllGlobals();
    }
  });

it.each(['getItem', 'setItem'] as const)(
  'a blocked sessionStorage.%s still opens the owner partition and exposes an unreadable library',
  async method => {
    const session = { getItem: () => null, setItem: () => {} };
    const denied = vi.spyOn(session, method).mockImplementation(() => {
      throw new Error('session denied');
    });
    vi.stubGlobal('sessionStorage', session);
    try {
      const auth = createFirebaseAccess(config);
      await auth.signIn(1280);
      changeUser({ uid: 'A' });
      const store = createMemoryStore();
      const read = vi.spyOn(store, 'read').mockRejectedValue(new Error('unreadable'));
      render(<App auth={auth} store={store}
        loadCards={async () => ({ ok: true, value: { version: 1, generatedAt: 'test', cards: [] } })}
        loadAuthored={() => ({ ok: true, value: { cards: [], evidence: [] } })} />);
      await screen.findByText(editorMessages.memoryOnly);
      expect(denied).toHaveBeenCalledOnce();
      expect(read).toHaveBeenCalledWith('A', expect.stringMatching(/^[a-f0-9-]{36}$/u));
      expect(screen.getByText(editorMessages.readFailed)).toBeVisible();
      expect(screen.getByRole('button', { name: 'ログアウトする' })).toBeEnabled();
      expect(screen.getByRole('button', { name: editorMessages.reload })).toBeEnabled();
      expect(screen.queryByRole('button', { name: editorMessages.export })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

it('keeps the observed UID and reports a redirect failure without opening the guest partition',
  async () => {
    await createFirebaseAccess(config).signIn(375);
    sdk.auth.currentUser = { uid: 'A' };
    sdk.result.mockRejectedValueOnce(new Error('redirect'));
    const { read, auth } = renderAccount();
    const alert = await screen.findByRole('alert');
    expect(auth.getSnapshot()).toMatchObject({ kind: 'account', owner: 'A' });
    expect(alert).toHaveTextContent(editorMessages.redirectFailed);
    await waitFor(() => expect(read).toHaveBeenCalledWith('A', 'tab'));
    expect(read).not.toHaveBeenCalledWith(null, 'tab');
    await act(async () => changeUser({ uid: 'B' }));
    await waitFor(() => expect(read).toHaveBeenLastCalledWith('B', 'tab'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

it('shows the guest fallback only when redirect recovery has no authenticated account', async () => {
  await createFirebaseAccess(config).signIn(375);
  sdk.result.mockRejectedValueOnce(new Error('redirect'));
  const { read, auth } = renderAccount();
  expect(await screen.findByRole('alert')).toHaveTextContent(editorMessages.authFailed);
  expect(auth.getSnapshot()).toEqual({ kind: 'failed', owner: null });
  await waitFor(() => expect(read).toHaveBeenLastCalledWith(null, 'tab'));
});

it('switches the injected editor to the UID partition and returns to the guest on sign-out', async () => {
  const { read, auth } = renderAccount();
  await screen.findByText('このブラウザにだけ保存しています');
  expect(read).toHaveBeenLastCalledWith(null, 'tab');
  expect(sdk.start).not.toHaveBeenCalled();
  await act(async () => {
    await auth.signIn(1280);
    changeUser({ uid: 'A' });
  });
  await waitFor(() => expect(read).toHaveBeenLastCalledWith('A', 'tab'));
  await act(async () => changeUser({ uid: 'B' }));
  await waitFor(() => expect(read).toHaveBeenLastCalledWith('B', 'tab'));
  await act(async () => changeUser(null));
  await waitFor(() => expect(read).toHaveBeenLastCalledWith(null, 'tab'));
});

it('updates the active UID even if the startup marker cannot be persisted', async () => {
  const storage = { getItem: () => null, removeItem: vi.fn(),
    setItem() { throw new Error('quota'); } } as unknown as Storage;
  const access = createFirebaseAccess(config, storage);
  expect(await access.signIn(1280)).toBe('ok');
  changeUser({ uid: 'A' });
  expect(access.getSnapshot().owner).toBe('A');
  changeUser({ uid: 'B' });
  expect(access.getSnapshot().owner).toBe('B');
  changeUser(null);
  expect(access.getSnapshot().owner).toBeNull();
  expect(await access.signIn(375)).toBe('failed');
  expect(sdk.redirect).not.toHaveBeenCalled();
});

it('returns an auth failure for a cancelled popup without leaving a restoration marker', async () => {
  sdk.popup.mockRejectedValueOnce(new Error('cancelled'));
  const access = createFirebaseAccess(config);
  expect(await access.signIn(1280)).toBe('failed');
  expect(createFirebaseAccess(config).getSnapshot().kind).toBe('guest');
});
