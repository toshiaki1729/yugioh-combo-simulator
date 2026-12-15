import { expect, it } from 'vitest';
import type { LibraryStore, StoreSnapshot } from '../../src/library';
import { checkAdoption, createGate } from './adoptionScene';
import { makeRecords, setupClient, startAccount } from './syncScene';

const volatile = { kind: 'memoryOnly' } as const;
const route = { kind: 'route', id: 'route' } as const;
const selection = { deckId: 'small', routeId: route.id, branchId: null };

function failCommit(store: LibraryStore): LibraryStore {
  return { ...store, async commit() { throw new Error('local write failure'); } };
}

it('a failed deletion check preserves the acknowledgement of the preceding save', async () => {
  const { client, store, remote, statuses } = setupClient();
  const { records, edit } = makeRecords();
  await client.open('A');
  const empty = await client.consent(true);
  const view = await client.save(empty, records, selection);
  await client.whenIdle();
  checkAdoption(view, records, statuses, { kind: 'saved' });
  store.commit = failCommit(store).commit;
  const refused = await client.save(view, edit('deletion', 'second'), empty.selection, route);
  expect(refused.refusal?.code).toBe('deletion-unavailable');
  checkAdoption(refused, records, statuses, { kind: 'saved' });
  expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
});

it('#7: refuses an obsolete save over the first memory-only change', async () => {
  const { store, remote, edit } = await startAccount();
  const { client, statuses } = setupClient(failCommit(store), remote, 'reader');
  const base = await client.open('A');
  const first = edit('route', 'only in memory');
  await client.save(base, first, selection);
  const stale = await client.save(base, edit('route', 'obsolete'), selection);
  expect(stale.refusal?.code).toBe('stale-library');
  checkAdoption(stale, first, statuses, volatile);
  await client.open('B');
  checkAdoption(await client.open('A'), first, statuses, volatile);
});

for (const operation of ['removeConflict', 'select', 'consent', 'refreshReceipts', 'loadWinner']) {
  it.each([false, true])(
    `#7: ${operation} preserves a memory-only export across owners (started before failure %s)`,
    async delayed => {
      const { store, remote, client, base, edit } = await startAccount();
      remote.next = 'offline';
      await client.save(base, edit('route', 'older copy'), selection);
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
      const failed = await editor.save(opened, records, selection);
      checkAdoption(failed, records, reader.statuses, volatile);
      finish.release();
      const adopted = await (delivery ?? perform());
      if (adopted) checkAdoption(adopted, records, reader.statuses, volatile);
      expect(reader.statuses.at(-1)).toEqual(volatile);
      expect((await store.readShared('A')).records).toEqual(base.records);
      checkAdoption(await editor.open('B'), {}, reader.statuses, { kind: 'localOnly' });
      const returned = await editor.open('A');
      checkAdoption(returned, records, reader.statuses, volatile);
      expect(returned.pending.map(change => change.id)).toEqual(['reader-1']);
      expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-2']);
    });
}

for (const mode of ['explicit', 'inferred']) {
  for (const api of ['save', 'saveWithOutcome'] as const) {
    it.each([false, true])(
      `${api} refuses ${mode} signed-in deletion without a shared transaction (memory already %s)`,
      async retained => {
        const { store, remote, base, edit } = await startAccount();
        const { client, statuses } = setupClient(failCommit(store), remote, 'reader');
        let view = await client.open('A');
        if (retained) view = await client.save(view, edit('route', 'working'), selection);
        const before = await store.readShared('A');
        const item = mode === 'explicit' ? route : undefined;
        const withoutRoute = edit('deletion', 'second');
        const result = await client[api](view, withoutRoute, base.selection, item);
        const refused = 'snapshot' in result ? result.snapshot : result;
        expect(refused.refusal?.code).toBe('deletion-unavailable');
        expect(refused.pending).toEqual(view.pending);
        expect(refused.selection).toEqual(view.selection);
        expect(refused.revisions).toEqual(view.revisions);
        expect(refused.records).toEqual(view.records);
        checkAdoption(refused, view.records, statuses, retained ? volatile : { kind: 'saved' });
        expect(await store.readShared('A')).toEqual(before);
        expect(await client.listConflicts()).toEqual([]);
        expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
      });
  }
}
