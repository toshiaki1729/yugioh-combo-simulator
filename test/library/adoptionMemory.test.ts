import { expect, it } from 'vitest';
import type { LibraryStore, StoreSnapshot } from '../../src/library';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { checkAdoption, createGate } from './adoptionScene';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { makeRecords, setupClient, startAccount } from './syncScene';

const route = { kind: 'route', id: 'route' } as const;
const selection = { deckId: 'small', routeId: route.id, branchId: null };

function failCommit(store: LibraryStore): LibraryStore {
  return { ...store, async commit() { throw new Error('local write failure'); } };
}

it('a failed deletion check preserves the acknowledgement of the preceding save', async () => {
  const { client, store, remote, statuses, memoryOnly } = setupClient();
  const { records, edit } = makeRecords();
  await client.open('A');
  const empty = await client.consent(true);
  const view = await client.save(empty, records, selection);
  await client.whenIdle();
  checkAdoption(view, records, statuses, { kind: 'saved' });
  store.commit = failCommit(store).commit;
  const before = await store.readShared('A');
  await expect(client.save(view, edit('deletion', 'second'), empty.selection, route))
    .rejects.toBeInstanceOf(LocalStorageFailure);
  expect(client.failed()).toBe(true);
  await restoreFrozen(memoryOnly, 'A', records);
  expect(await store.readShared('A')).toEqual(before);
  expect(before.settled?.['tab-1']).toBe('acknowledged');
  expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
});

it('#7: refuses an obsolete save over the first memory-only change', async () => {
  const { store, remote, edit } = await startAccount();
  const { client, memoryOnly } = setupClient(failCommit(store), remote, 'reader');
  const base = await client.open('A');
  const first = edit('route', 'only in memory');
  await expect(client.save(base, first, selection)).rejects.toBeInstanceOf(LocalStorageFailure);
  const files = checkFrozen(memoryOnly, 'A', base.records, first);
  await expect(client.save(base, edit('route', 'obsolete'), selection))
    .rejects.toBeInstanceOf(LocalStorageFailure);
  await client.open('B');
  await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
  expect(await restoreFrozen(memoryOnly, 'A', base.records, first)).toEqual(files);
});

for (const operation of ['removeConflict', 'select', 'consent', 'refreshReceipts', 'loadWinner']) {
  it.each([false, true])(
    `#7: ${operation} preserves a memory-only export across owners (started before failure %s)`,
    async delayed => {
      const { store, remote, client, base, edit } = await startAccount();
      remote.next = 'offline';
      const older = edit('route', 'older copy');
      await client.save(base, older, selection);
      await client.whenIdle();
      const archived = await client.loadWinner();
      if (archived.kind !== 'loaded') throw new Error(archived.code);
      expect(archived.copies.map(row => row.id)).toEqual(['tab-2']);
      const started = createGate();
      const finish = createGate();
      async function deliver<Value>(result: Promise<Value>) {
        const value = await result;
        started.release();
        if (delayed) await finish.paused;
        return value;
      }
      const failing: LibraryStore = {
        ...failCommit(store),
        removeConflict: (...args) => deliver(store.removeConflict(...args)),
        select: (...args) => deliver(store.select(...args)),
        consent: (...args) => deliver(store.consent(...args)),
        reconcile: (...args) => deliver(store.reconcile!(...args)),
      };
      const reader = setupClient(failing, remote, 'reader');
      const editor = reader.client;
      const opened = await editor.open('A');
      expect((await editor.readCopies()).copies).toMatchObject([{ id: 'tab-2', records: older }]);
      async function perform(): Promise<StoreSnapshot | undefined> {
        if (operation === 'removeConflict') return editor.removeConflict('tab-2');
        if (operation === 'select') return editor.select(base.selection);
        if (operation === 'consent') return editor.consent(false);
        const result = operation === 'loadWinner'
          ? await editor.loadWinner() : await editor.refreshReceipts();
        if (result.kind === 'loaded') return result.snapshot;
      }
      const delivery = delayed ? perform() : undefined;
      if (delayed) await started.paused;
      const records = edit('route', 'only in memory');
      await expect(editor.save(opened, records, selection)).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(editor.failed()).toBe(true);
      const files = checkFrozen(reader.memoryOnly, 'A', base.records, records, older);
      finish.release();
      await expect(delivery ?? perform()).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await editor.retry()).toBe(false);
      expect((await store.readShared('A')).records).toEqual(base.records);
      checkAdoption(await editor.open('B'), {}, reader.statuses, { kind: 'localOnly' });
      await expect(editor.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(reader.memoryOnly, 'A', base.records, records, older)).toEqual(files);
      const removed = delayed && operation === 'removeConflict';
      expect((await store.listConflicts('A')).map(row => row.id)).toEqual(removed ? [] : ['tab-2']);
      expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-2']);
    });
}

for (const mode of ['explicit', 'inferred']) {
  for (const api of ['save', 'saveWithOutcome'] as const) {
    it.each([false, true])(
      `${api} refuses ${mode} signed-in deletion without a shared transaction (memory already %s)`,
      async retained => {
        const { store, remote, base, edit } = await startAccount();
        const { client, memoryOnly } = setupClient(failCommit(store), remote, 'reader');
        const view = await client.open('A');
        const working = edit('route', 'working');
        if (retained) {
          await expect(client.save(view, working, selection)).rejects.toBeInstanceOf(LocalStorageFailure);
        }
        const before = await store.readShared('A');
        const item = mode === 'explicit' ? route : undefined;
        const withoutRoute = edit('deletion', 'second');
        await expect(client[api](view, withoutRoute, base.selection, item))
          .rejects.toBeInstanceOf(LocalStorageFailure);
        expect(client.failed()).toBe(true);
        await restoreFrozen(memoryOnly, 'A', view.records, ...(retained ? [working] : []));
        expect(await store.readShared('A')).toEqual(before);
        await expect(client.listConflicts()).rejects.toBeInstanceOf(LocalStorageFailure);
        expect(await store.listConflicts('A')).toEqual([]);
        expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
      });
  }
}

it.each(['pending', 'listConflicts', 'refreshReceipts', 'archived', 'discarded'])(
  'T138: a failed read freezes offered versions of a route (%s X)', async stage => {
    const { store, remote, base, edit } = await startAccount();
    const first = edit('route', 'X');
    const latest = edit('route', 'Y');
    const earlier = await store.commit('A', 'writer', base, first, selection, 'X');
    await store.commit('A', 'writer', earlier, latest, selection, 'Y');
    const { client, memoryOnly } = setupClient(store, remote, 'reader');
    const opened = await client.open('A');
    expect(opened.records).toEqual(latest);
    expect((await client.readCopies()).pending).toMatchObject([
      { id: 'X', records: first }, { id: 'Y', records: latest },
    ]);
    const expected = [latest];
    if (stage === 'listConflicts') {
      expect(await client.listConflicts()).toEqual([]);
    } else if (stage === 'refreshReceipts') {
      const refresh = await client.refreshReceipts();
      expect(refresh).toMatchObject({ kind: 'loaded', copies: [] });
    } else if (stage !== 'pending') {
      const recovered = await client.loadWinner();
      if (recovered.kind !== 'loaded') throw Error(recovered.code);
      expect(recovered.copies.map(row => row.id)).toEqual(['X', 'Y']);
      expected.push(base.records);
      if (stage === 'discarded') await client.removeConflict('X');
    }
    if (stage !== 'discarded') expected.push(first);
    store.readCopies = async () => { throw Error('storage unavailable'); };
    await expect(client.readCopies()).rejects.toBeInstanceOf(LocalStorageFailure);
    expect(client.failed()).toBe(true);
    const failure = client.failure();
    expect(failure?.files.map(file => file.records)).toEqual(expect.arrayContaining(expected));
    await restoreFrozen(memoryOnly, 'A', ...expected);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
  });
