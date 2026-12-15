import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator, getAuth, getRedirectResult, GoogleAuthProvider, onAuthStateChanged,
  signInWithPopup, signInWithRedirect, signOut,
} from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore/lite';
import type { AccountState, FirebaseConfig } from './firebaseAccess';
import { createFirestoreRemote } from './firebaseRemote';

const EMULATOR_HOST = '127.0.0.1';
const AUTH_PORT = 9099;
const FIRESTORE_PORT = 8080;

/** UID は SDK の通知からだけ取得する。Web 設定の authDomain には配信元を指定する。 */
export function connectFirebase(config: FirebaseConfig, update: (next: AccountState) => void) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const database = getFirestore(app);
  if (config.projectId.startsWith('demo-')) {
    connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${AUTH_PORT}`, { disableWarnings: true });
    connectFirestoreEmulator(database, EMULATOR_HOST, FIRESTORE_PORT);
  }
  const remote = createFirestoreRemote(database, () => auth.currentUser?.uid ?? null);
  const ready = new Promise<void>((resolve, reject) => {
    onAuthStateChanged(auth, user => {
      if (user) update({ kind: 'account', owner: user.uid, remote });
      else update({ kind: 'guest', owner: null });
      resolve();
    }, reject);
  });
  return {
    ready,
    async restore() {
      await ready;
      await getRedirectResult(auth);
    },
    signIn(redirect: boolean) {
      const provider = new GoogleAuthProvider();
      return redirect ? signInWithRedirect(auth, provider) : signInWithPopup(auth, provider);
    },
    signOut: () => signOut(auth),
  };
}
