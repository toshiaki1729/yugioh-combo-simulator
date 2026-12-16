import { expect, it } from 'vitest';
import { createLibraryClient, readLibrary, type LibraryRecords } from '../../src/library';
import { createMemoryStore, type StoreSnapshot } from '../../src/library/store';
import { InactiveOwnerError } from '../../src/library/sync';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { FakeRemote, checkExport, makeRecords, setupClient, startAccount } from './syncScene';

function checkOwner(snapshot: StoreSnapshot, owner: string | null, records: LibraryRecords) {
  expect(snapshot.owner).toBe(owner);
  expect(snapshot.records).toEqual(records);
  const { decks, routes, environments } = readLibrary(snapshot.records);
  const expected = readLibrary(records);
  expect(decks).toEqual(expected.decks);
  expect(routes).toEqual(expected.routes);
  expect(environments).toEqual(expected.environments);
  checkExport(snapshot, records);
}

function holdUpload() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

it('partitions consent, lists, selection, reads, exports and pending uploads across sign-ins', async () => {
  const { client, remote, statuses, read } = setupClient();
  const { edit } = makeRecords();
  const local = edit('deck', 'Local');
  const first = edit('deck', 'Alice');
  const second = edit('deck', 'Bob');
  const guest = await client.open(null);
  const selection = { ...guest.selection, deckId: 'small' };
  const localOnly = await client.save(guest, local, selection);
  await client.consent(true);
  await client.retry();
  checkOwner(localOnly, null, local);
  expect(statuses.at(-1)).toEqual({ kind: 'localOnly' });
  expect(remote.requests).toEqual([]);

  const empty = await client.open('A');
  checkOwner(empty, 'A', {});
  expect(empty.selection.deckId).toBeNull();
  const selected = { ...selection, routeId: 'route' };
  const declined = await client.save(empty, first, selected);
  await client.consent(false);
  await client.retry();
  client.close();
  const reloaded = await client.open('A');
  checkOwner(reloaded, 'A', first);
  expect(reloaded.consent).toBe(false);
  expect(reloaded.selection).toEqual(selected);
  expect(reloaded.pending).toEqual(declined.pending);
  expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'consent' });
  expect(remote.requests).toEqual([]);

  remote.next = 'offline';
  await client.consent(true);
  await client.whenIdle();
  expect(remote.requests.map(row => row.owner)).toEqual(['A']);
  expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
  const signedOut = await client.open(null);
  checkOwner(signedOut, null, local);
  expect(signedOut.selection).toEqual(selection);
  await client.retry();
  expect(remote.requests).toHaveLength(1);

  const other = await client.open('B');
  checkOwner(other, 'B', {});
  expect(other.consent).toBe(false);
  expect(other.pending).toEqual([]);
  await expect(client.save(reloaded, first, selected)).rejects.toBeInstanceOf(InactiveOwnerError);
  const bob = await client.save(other, second, selection);
  checkOwner(bob, 'B', second);
  await client.retry();
  expect(remote.requests).toHaveLength(1);
  await client.consent(true);
  await client.whenIdle();
  expect(remote.requests.map(row => row.owner)).toEqual(['A', 'B']);
  expect(remote.requests[1].change.entries).toEqual(bob.pending[0].entries);
  checkOwner(await read('B'), 'B', second);

  const alice = await client.open('A');
  checkOwner(alice, 'A', first);
  expect(alice.consent).toBe(true);
  expect(alice.selection).toEqual(selected);
  expect(alice.pending).toMatchObject([{ id: declined.pending[0].id, error: 'offline' }]);
  expect(remote.requests).toHaveLength(2);
  await client.retry();
  expect(remote.requests.map(row => row.owner)).toEqual(['A', 'B', 'A']);
  expect(remote.requests[2].change.entries).toEqual(declined.pending[0].entries);
  expect((await read()).pending).toEqual([]);
});

it('keeps a late acknowledgement only for its owner after switching during retry', async () => {
  const { client, remote, base, edit, statuses, read } = await startAccount();
  remote.next = 'offline';
  await client.save(base, edit('route', 'Alice'), base.selection);
  await client.whenIdle();
  const pending = await read();
  const hold = holdUpload();
  remote.wait = hold.wait;
  const retry = client.retry();
  await expect.poll(() => remote.requests.length).toBe(3);
  const bob = await client.open('B');
  statuses.length = 0;
  hold.release();
  await retry;
  expect(statuses).toEqual([]);
  expect(await read('B')).toEqual(bob);
  const retained = await read();
  expect(retained).toEqual({ ...pending,
    settled: { ...pending.settled, 'tab-2': 'acknowledged' }, submittedIds: [],
    imagePendingIds: ['tab-2'] });
  expect(remote.requests.every(row => row.owner === 'A')).toBe(true);
  await client.open('A');
  await client.retry();
  expect((await read()).pending).toEqual([]);
  expect(remote.requests).toHaveLength(3);
  expect(remote.accepted.size).toBe(2);
});

it('keeps every queued edit while waiting for a remote acknowledgement', async () => {
  const { client, remote, base, edit, statuses, read } = await startAccount();
  const hold = holdUpload();
  remote.wait = hold.wait;
  const first = await client.save(base, edit('route', 'first'), base.selection);
  const second = await client.save(first, edit('route', 'second'), first.selection);
  expect(second.pending).toHaveLength(2);
  expect(second.pending[1].entries[0].baseRevision).toBe(first.pending[0].id);
  expect(statuses).not.toContainEqual({ kind: 'saved' });
  hold.release();
  await client.whenIdle();
  expect(remote.requests.slice(1).map(row => row.change)).toEqual(second.pending);
  expect((await read()).pending).toEqual([]);
  expect(statuses.at(-1)).toEqual({ kind: 'saved' });
});

it('keeps the admitted edit exportable and refuses further writes after local failure', async () => {
  const store = createMemoryStore();
  const remote = new FakeRemote();
  const memoryOnly = new Map();
  const client = createLibraryClient({ remote, memoryOnly, clientId: 'tab',
    createChangeId: () => 'first',
    store: { ...store, commit: async () => { throw new Error('write'); } } });
  await client.open('A');
  const base = await client.consent(true);
  const { records, edit } = makeRecords();
  await expect(client.save(base, records, base.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
  const first = checkFrozen(memoryOnly, 'A', base.records, records);
  await expect(client.save(base, edit('deck', 'second'), base.selection))
    .rejects.toBeInstanceOf(LocalStorageFailure);
  await expect(client.select({ ...base.selection, deckId: 'small' }))
    .rejects.toBeInstanceOf(LocalStorageFailure);
  expect(await client.retry()).toBe(false);
  expect(await restoreFrozen(memoryOnly, 'A', base.records, records)).toEqual(first);
  expect(remote.requests).toEqual([]);
  expect((await store.read('A', 'tab')).records).toEqual({});
});

it('does not upload when disclosure consent could not be committed locally', async () => {
  const store = createMemoryStore();
  const remote = new FakeRemote();
  const memoryOnly = new Map();
  const client = createLibraryClient({ remote, memoryOnly, clientId: 'tab',
    createChangeId: () => 'first',
    store: { ...store, consent: async () => { throw new Error('consent'); } } });
  const base = await client.open('A');
  const { records } = makeRecords();
  await client.save(base, records, base.selection);
  await expect(client.consent(true)).rejects.toBeInstanceOf(LocalStorageFailure);
  expect(await client.retry()).toBe(false);
  expect(remote.requests).toEqual([]);
  const durable = await store.readShared('A');
  expect(durable.consent).toBe(false);
  expect(durable.pending).toHaveLength(1);
  checkFrozen(memoryOnly, 'A', records);
});

it('discards the old owner’s startup result when another account has opened', async () => {
  const store = createMemoryStore();
  const hold = holdUpload();
  const { client, statuses } = setupClient({ ...store,
    read: async (owner, id) => {
      if (owner === 'A') await hold.wait;
      return store.read(owner, id);
    } });
  const old = client.open('A');
  checkOwner(await client.open('B'), 'B', {});
  hold.release();
  await expect(old).rejects.toBeInstanceOf(InactiveOwnerError);
  expect(statuses).toEqual([{ kind: 'localOnly' }]);
});
