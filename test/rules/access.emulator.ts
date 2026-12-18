import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { setLogLevel } from 'firebase/firestore';
import { afterAll, beforeAll, expect, it } from 'vitest';
import config from '../../firebase.json';
import indexes from '../../firestore.indexes.json';

let environment: RulesTestEnvironment;

beforeAll(async () => {
  const address = process.env.FIRESTORE_EMULATOR_HOST;
  if (!address || !/^(127\.0\.0\.1|localhost):\d+$/.test(address)) {
    throw new Error('Local Firestore emulator required');
  }
  const [host, port] = address.split(':');
  setLogLevel('silent');
  // CLI が firebase.json から読み込んだ規則を、他の試験と共有して検証する。
  environment = await initializeTestEnvironment({
    projectId: 'demo-combo',
    firestore: { host, port: Number(port) },
  });
});

afterAll(async () => {
  await environment?.cleanup();
});

const collections = ['heads', 'records', 'manifests', 'receipts', 'state', 'routes/example/nodes'];

it('exempts record and manifest payloads from indexing in the configured index file', () => {
  expect(config.firestore.indexes).toBe('firestore.indexes.json');
  expect(indexes.fieldOverrides).toContainEqual({
    collectionGroup: 'heads', fieldPath: 'parents',
    indexes: [{ arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' }],
  });
  for (const collectionGroup of ['records', 'manifests', 'heads']) {
    expect(indexes.fieldOverrides).toContainEqual({ collectionGroup, fieldPath: '*', indexes: [] });
  }
});

it.each(collections)('allows the owner to write, get, list and delete %s', async path => {
  const owner = crypto.randomUUID();
  const database = environment.authenticatedContext(owner).firestore();
  const rows = database.collection(`users/${owner}/${path}`);
  const record = rows.doc('entry');
  await assertSucceeds(record.set({ value: 1 }));
  await assertSucceeds(record.update({ value: 2 }));
  expect((await assertSucceeds(record.get())).get('value')).toBe(2);
  expect((await assertSucceeds(rows.get())).size).toBe(1);
  await assertSucceeds(record.delete());
});

for (const visitor of ['anonymous', 'other user']) {
  it.each(collections)(`denies ${visitor} get, list, create, update and delete under %s`, async path => {
    const owner = crypto.randomUUID();
    const target = `users/${owner}/${path}`;
    const author = environment.authenticatedContext(owner).firestore();
    await assertSucceeds(author.collection(target).doc('entry').set({ value: 1 }));
    const context = visitor === 'anonymous'
      ? environment.unauthenticatedContext()
      : environment.authenticatedContext(crypto.randomUUID());
    const rows = context.firestore().collection(target);
    const record = rows.doc('entry');
    await assertFails(record.get());
    await assertFails(rows.get());
    await assertFails(rows.doc('new').set({ value: 2 }));
    await assertFails(record.update({ value: 2 }));
    await assertFails(record.delete());
  });
}

it('denies writes outside the owner tree and enumeration of all users', async () => {
  const owner = crypto.randomUUID();
  const database = environment.authenticatedContext(owner).firestore();
  await assertFails(database.doc(`records/${owner}`).set({ value: 1 }));
  await assertFails(database.doc(`public/${owner}/records/entry`).set({ value: 1 }));
  await assertFails(database.collection('users').get());
});
