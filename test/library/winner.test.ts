import { expect, it, vi } from 'vitest';
import {
  advanceStoreSnapshot, createLibraryClient, createMemoryStore, readLibrary, recordKey,
  type LibraryRemote,
} from '../../src/library';
import { checkExport, makeRecords, setupClient, startAccount } from './syncScene';

const owner = 'A';
const deck = recordKey('deck', 'small');
const environment = recordKey('environment', 'environment');

async function rejectFirst() {
  const setup = await startAccount();
  const { client, remote, base, edit } = setup;
  const winner = edit('deck', 'winner');
  const remoteChange = advanceStoreSnapshot(base, winner, base.selection, 'device');
  await remote.publish(owner, remoteChange.pending[0]);
  const first = await client.save(base, edit('deck', 'loss1'), base.selection);
  await client.whenIdle();
  return { ...setup, first, winner };
}

it.each([true, false])('C49: preserves remote loss2 when only loss1 is removed (reload %s)',
  async reload => {
    const { client, store, edit, first } = await rejectFirst();
    const current = reload ? await client.open(owner) : first;
    const second = edit('deck', 'loss2');
    await client.save(current, second, first.selection);
    await client.whenIdle();
    const shared = await store.readShared(owner);
    const winner = edit('deck', 'winner3');
    await store.commit(owner, 'different', shared, winner, shared.selection, 'winner3');
    const copies = await client.listConflicts();
    expect(copies.map(row => row.id)).toEqual(['tab-2', 'tab-3']);
    await client.removeConflict(copies[0].id);
    checkExport(await client.open(owner), second);
    for (const reader of [client, setupClient(store, undefined, 'fresh').client]) {
      const visible = await reader.open(owner);
      const remaining = await reader.listConflicts();
      expect(remaining.map(row => row.id)).toEqual(['tab-3']);
      checkExport({ ...visible, records: remaining[0].records }, second);
      expect(readLibrary(remaining[0].records).decks[0].name).toBe('loss2');
    }
  });

it('C53: restores latest originating edit after delayed rejection of an earlier change', async () => {
  const { store, base, edit } = await startAccount();
  const first = await store.commit(owner, 'one', base, edit('deck', 'one'), base.selection, 'a');
  await store.commit(owner, 'two', first, edit('deck', 'two'), base.selection, 'b');
  const latest = edit('deck', 'three');
  await store.commit(owner, 'one', first, latest, base.selection, 'c');
  await store.settle(owner, 'other', 'a', 'conflict');
  const visible = await store.read(owner, 'one');
  checkExport(visible, latest);
  expect((await store.listConflicts(owner)).map(row => row.id)).toEqual(['a', 'c']);
});

it('archives unrelated pending work once alongside the loser and edits against the winner',
  async () => {
    const { client, remote, winner, read, edit } = await rejectFirst();
    const loss = await read();
    const unrelated = edit('environment', 'pending')[environment];
    remote.next = 'offline';
    const pending = { ...loss.records, [environment]: unrelated };
    await client.save(loss, pending, loss.selection);
    await client.whenIdle();
    const requests = remote.requests.length;
    const result = await client.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    const loaded = result.snapshot;
    checkExport(loaded, winner);
    expect(loaded.pending).toEqual([]);
    expect(result.archivedChangeIds).toEqual(['tab-3']);
    expect(result.copies.map(row => row.id)).toEqual(['tab-2', 'tab-3']);
    checkExport({ ...loaded, records: result.copies[0].records }, loss.records);
    checkExport({ ...loaded, records: result.copies[1].records }, pending);
    expect(loaded.revisions[deck]).toBe('device');
    expect(loaded.conflict).toBe(false);
    await client.retry();
    const again = await client.loadWinner();
    if (again.kind !== 'loaded') throw new Error(again.code);
    expect(again.archivedChangeIds).toEqual([]);
    expect(again.copies).toEqual(result.copies);
    expect(remote.requests).toHaveLength(requests);
    const next = edit('deck', 'after');
    await client.save(again.snapshot, next, loaded.selection);
    await client.whenIdle();
    await client.retry();
    const fresh = (await remote.read(owner)).image;
    expect(fresh.records).toEqual(next);
    expect(fresh.revisions[deck]).toBe('tab-4');
    expect(remote.requests.slice(requests).map(row => row.change.id)).toEqual(['tab-4']);
    expect(remote.requests.at(-1)?.change.entries).toMatchObject([{ key: deck, baseRevision: 'device' }]);
    expect(await client.listConflicts()).toEqual(result.copies);
    checkExport(await client.open(owner), next);
  });

it('refuses failed or interrupted winner reads after changing owner without applying stale data',
  async () => {
    const { store, remote, read } = await rejectFirst();
    const before = await read();
    const copies = await store.listConflicts(owner);
    let release!: () => void;
    const paused = new Promise<void>(resolve => { release = resolve; });
    const load = vi.fn<NonNullable<LibraryRemote['read']>>()
      .mockResolvedValueOnce({ kind: 'failed', code: 'offline' })
      .mockImplementationOnce(async user => {
        await paused;
        return remote.read(user);
      });
    const client = createLibraryClient({ store, clientId: 'tab', createChangeId: () => 'change',
      remote: { read: load, publish: remote.publish.bind(remote) } });
    await client.open(owner);
    expect(await client.loadWinner()).toEqual({ kind: 'failed', code: 'offline' });
    expect(await read()).toEqual(before);
    expect(await store.listConflicts(owner)).toEqual(copies);
    const loading = client.loadWinner();
    await expect.poll(() => load.mock.calls.length).toBe(2);
    const other = await client.open('B');
    release();
    expect((await loading).kind).toBe('failed');
    expect(await read('B')).toEqual(other);
    expect(await read()).toEqual(before);
    expect(await store.listConflicts(owner)).toEqual(copies);
  });

it('keeps the conflict visible when another losing edit arrives during the winner read', async () => {
  const { client, remote, first, edit, statuses } = await rejectFirst();
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  const read = remote.read.bind(remote);
  const load = vi.spyOn(remote, 'read').mockImplementationOnce(async user => {
    await paused;
    return read(user);
  });
  const loading = client.loadWinner();
  await expect.poll(() => load.mock.calls.length).toBe(1);
  await client.save(first, edit('deck', 'loss2'), first.selection);
  await client.whenIdle();
  release();
  expect((await loading).kind).toBe('failed');
  expect(statuses.at(-1)?.kind).toBe('conflict');
  checkExport(await client.open(owner), edit('deck', 'loss2'));
});

it('refuses signed-in recovery without a remote read and keeps the queue intact', async () => {
  const { store, remote, base, edit } = await startAccount();
  const client = createLibraryClient({ store, clientId: 'writer', createChangeId: () => 'edit',
    remote: { publish: remote.publish.bind(remote) } });
  await client.open(owner);
  remote.next = 'offline';
  await client.save(base, edit('route', 'pending'), base.selection);
  await client.whenIdle();
  const before = await store.readShared(owner);
  expect(before.pending.map(row => row.id)).toEqual(['edit']);
  expect((await client.loadWinner()).kind).toBe('failed');
  expect(await store.readShared(owner)).toEqual(before);
  expect(await client.listConflicts()).toEqual([]);
});

it('does not recreate a discarded losing copy during explicit recovery', async () => {
  const { client, winner } = await rejectFirst();
  expect((await client.listConflicts()).map(row => row.id)).toEqual(['tab-2']);
  await client.removeConflict('tab-2');
  const result = await client.loadWinner();
  if (result.kind !== 'loaded') throw Error(result.code);
  expect(result.archivedChangeIds).toEqual([]);
  expect(result.copies).toEqual([]);
  expect(result.snapshot.pending).toEqual([]);
  checkExport(await client.open(owner), winner);
  expect(await client.listConflicts()).toEqual([]);
});

it('downloads an incompatible header with its revision and original bytes into an empty store',
  async () => {
    const { remote, base } = await startAccount();
    const header = recordKey('route', 'route');
    remote.records.set(JSON.stringify([owner, header]), ' {');
    const { client } = setupClient(createMemoryStore(), remote, 'fresh');
    await client.open(owner);
    const result = await client.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    expect(result.snapshot.revisions[header]).toBe(base.revisions[header]);
    checkExport(await client.open(owner), { ...base.records, [header]: ' {' });
    expect(readLibrary(result.snapshot.records).preserved[header]).toBe(' {');
  });

it('detaches a signed-out losing view while retaining its original export', async () => {
  const { client, store } = setupClient();
  const { records, edit } = makeRecords();
  const initial = await client.open(null);
  const base = await client.save(initial, records, initial.selection);
  await store.commit(null, 'other', base, edit('deck', 'winner'), base.selection, 'other');
  await client.save(base, edit('deck', 'loser'), base.selection);
  const shared = await store.readShared(null);
  expect(shared.pending.length).toBeGreaterThan(0);
  expect((await client.loadWinner()).kind).toBe('loaded');
  expect(await store.readShared(null)).toEqual(shared);
  checkExport(await client.open(null), edit('deck', 'winner'));
  expect((await client.listConflicts())[0].records).toEqual(edit('deck', 'loser'));
});
