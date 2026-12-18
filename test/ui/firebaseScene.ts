import { act } from '@testing-library/react';
import { beforeEach, vi } from 'vitest';

type User = { uid: string } | null;
const sdk = vi.hoisted(() => ({
  auth: { currentUser: null as User },
  start: vi.fn(), observe: vi.fn<(user: User) => void>(),
  initial: vi.fn((notify: (user: User) => void, user: User) => notify(user)),
  popup: vi.fn(), redirect: vi.fn(), result: vi.fn(), logout: vi.fn(),
  authEmulator: vi.fn(), database: vi.fn(), firestoreEmulator: vi.fn(),
}));

export { sdk };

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

export const config = { projectId: 'demo-combo', appId: 'demo-app', authDomain: 'demo-combo.web.app',
  apiKey: 'demo' };

export function changeUser(user: User) {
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

export async function showPage(persisted: boolean) {
  await act(async () => {
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
  });
}

export async function returnFromRedirect() {
  window.dispatchEvent(new Event('pagehide'));
  await showPage(true);
}
