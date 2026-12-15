import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { createMemoryStore } from '../../src/library';
import { createFirebaseAccess, readFirebaseConfig } from '../../src/storage/firebaseAccess';
import { editorMessages } from '../../src/ui/editorMessages';
import { makeRecords } from '../library/syncScene';

type User = { uid: string } | null;
const sdk = vi.hoisted(() => ({
  auth: { currentUser: null as User },
  start: vi.fn(), observe: vi.fn<(user: User) => void>(),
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
    notify(sdk.auth.currentUser);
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

function renderAccount() {
  const store = createMemoryStore();
  const read = vi.spyOn(store, 'read');
  const auth = createFirebaseAccess(config);
  render(<App auth={auth} store={store} clientId="tab"
    loadCards={async () => ({ ok: true, value: { version: 1, generatedAt: 'test', cards: [] } })}
    loadAuthored={() => ({ ok: true, value: { cards: [], evidence: [] } })} />);
  return { read, auth };
}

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
