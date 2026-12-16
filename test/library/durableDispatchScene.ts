import { IDBFactory } from 'fake-indexeddb';
import { expect, onTestFinished } from 'vitest';
import { encodeLibrary, readLibrary, removeLibraryItem, renameLibraryItem } from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';
import { addSibling } from './deletionAdmission';
import { FakeRemote, makeRecords, setupClient } from './syncScene';

const owner = 'A';
const route = { kind: 'route', id: 'route' } as const;

export async function prepareDispatch(operation: 'edit' | 'confirmed deletion') {
  const factory = new IDBFactory();
  const name = crypto.randomUUID();
  function connect() {
    const store = createIndexedDbStore(name, factory);
    onTestFinished(() => store.close());
    return store;
  }
  const store = connect();
  const remote = new FakeRemote();
  const { records } = makeRecords();
  const original = addSibling(records);
  const blank = await store.consent(owner, 'writer', true);
  const seed = await store.commit(owner, 'writer', blank, original, blank.selection, 'seed');
  expect(await remote.publish(owner, seed.pending[0])).toEqual({
    kind: 'acknowledged', changeId: 'seed',
  });
  const base = await store.settle(owner, 'writer', 'seed', 'saved');
  const deleting = operation === 'confirmed deletion';
  const library = readLibrary(original);
  const result = deleting ? removeLibraryItem(library, route, true)
    : renameLibraryItem(library, route, '変更後');
  const changed = valueOf(encodeLibrary(valueOf(result)));
  const queued = await store.commit(owner, 'writer', base, changed, base.selection, 'X',
    deleting ? route : undefined);
  expect(queued.refusal).toBeUndefined();
  expect(queued.pending.map(row => row.id)).toEqual(['X']);
  const { client, memoryOnly } = setupClient(store, remote, 'writer');
  await client.open(owner);
  onTestFinished(() => client.close());
  return { connect, store, remote, client, memoryOnly, queued, original, changed };
}
