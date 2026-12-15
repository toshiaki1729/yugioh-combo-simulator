import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore/lite';
import { afterEach } from 'vitest';
import { createFirestoreRemote } from '../../src/storage/firebaseRemote';

const apps: FirebaseApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map(app => deleteApp(app)));
});

export function makeDevice(owner: string, afterStage?: () => Promise<void>) {
  const address = process.env.FIRESTORE_EMULATOR_HOST;
  if (!address || !/^(127\.0\.0\.1|localhost):\d+$/.test(address)) {
    throw new Error('Local Firestore emulator required');
  }
  const [host, port] = address.split(':');
  const app = initializeApp({ projectId: 'demo-combo' }, crypto.randomUUID());
  apps.push(app);
  const database = getFirestore(app);
  connectFirestoreEmulator(database, host, Number(port), { mockUserToken: { sub: owner } });
  const remote = createFirestoreRemote(database, () => owner, afterStage);
  async function read() {
    const result = await remote.read(owner);
    if (result.kind === 'failed') throw new Error(result.code);
    return result.image;
  }
  return { database, remote, read };
}
