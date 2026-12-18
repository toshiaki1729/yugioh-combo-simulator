import { expect, it, vi } from 'vitest';
import {
  MAX_RECORD_BYTES, createLibraryClient, recordKey, type LibraryStore,
} from '../../src/library';
import { getLocalFailure, storageForTab } from '../../src/library/localFailure';
import { canRetrySave } from '../../src/library/saveStatus';
import { CancelledTransaction } from '../../src/library/storageGuard';
import { adapters, createAdapter } from './localFailureScene';
import { FakeRemote, makeRecords, setupClient } from './syncScene';

for (const adapter of adapters) {
  it.each(['throw', 'reject'])(`local failure: ${adapter} publish %s is a remote failure`,
    async timing => {
      const raw = createAdapter(adapter);
      const remote = new FakeRemote();
      const { client, statuses } = setupClient(raw, remote);
      await client.open('A');
      const base = await client.consent(true);
      const { records } = makeRecords();
      vi.spyOn(remote, 'publish').mockImplementationOnce(() => {
        if (timing === 'throw') throw new Error('remote');
        return Promise.reject(new Error('remote'));
      });
      await client.save(base, records, base.selection);
      await client.whenIdle();
      expect(client.failed()).toBe(false);
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'acknowledgement' });
      expect(await client.retry()).toBe(true);
      expect(statuses.at(-1)).toEqual({ kind: 'saved' });
      expect((await raw.readShared('A')).records).toEqual(records);
      client.close();
    });

  it(`local failure: ${adapter} handles validation, stale bases and damage as refusals`,
    async () => {
      const raw = createAdapter(adapter);
      const { records, edit } = makeRecords();
      const { client } = setupClient(raw);
      const blank = await client.open('A');
      const saved = await client.save(blank, records, blank.selection);
      const route = recordKey('route', 'route');
      const environment = recordKey('environment', 'environment');
      const oversized = { ...records, [environment]: 'x'.repeat(MAX_RECORD_BYTES + 1) };
      expect((await client.save(saved, oversized, blank.selection)).refusal?.code)
        .toBe('record-too-large');
      const stale = { ...saved, recoveryVersion: 1 };
      expect((await client.save(stale, edit('route', 'old'), blank.selection)).refusal?.code)
        .toBe('stale-library');
      const malformed = { ...records, [route]: 'unreadable' };
      await raw.commit('A', 'peer', saved, malformed, blank.selection, 'damage');
      expect((await client.save(saved, edit('route', 'new'), blank.selection)).refusal?.code)
        .toBe('invalid-record');
      expect((await client.open('A')).records[route]).toBe('unreadable');
      expect(client.failed()).toBe(false);
      client.close();
    });

  it(`local failure: ${adapter} intentional cancellation and inactive-owner refusal do not freeze`,
    async () => {
      const raw = createAdapter(adapter);
      const memoryOnly = new Map();
      const guarded = storageForTab(memoryOnly, raw);
      const base = await guarded.consent('A', 'tab', true);
      const { records } = makeRecords();
      const next = await guarded.commit('A', 'tab', base, records, base.selection, 'X');
      expect(await guarded.startPublication!('A', next, () => { throw new Error('sent'); },
        'X', () => false)).toBe(false);
      const image = { records: {}, revisions: {}, missing: [] };
      expect(await guarded.reconcile!('A', 'tab', next, image, () => false)).toBeUndefined();
      const mismatch = await guarded.commit('A', 'tab', { ...base, owner: 'B' },
        records, base.selection, 'Y');
      expect(mismatch.refusal?.code).toBe('owner-changed');
      vi.spyOn(raw, 'select').mockRejectedValueOnce(new CancelledTransaction());
      await expect(guarded.select('A', 'tab', base.selection)).rejects
        .toBeInstanceOf(CancelledTransaction);
      expect(getLocalFailure(memoryOnly, 'A')).toBeUndefined();
      expect((await guarded.readShared('A')).records).toEqual(records);
    });

  it(`local failure: ${adapter} without optional store methods still saves and lists copies`,
    async () => {
      const raw = createAdapter(adapter);
      const store: LibraryStore = { ...raw };
      delete store.readCopies;
      delete store.listPendingChanges;
      delete store.reconcile;
      delete store.startPublication;
      delete store.retainReceipts;
      delete store.watchReceipts;
      delete store.partitionOf;
      delete store.versionOf;
      const { client, statuses } = setupClient(store);
      await client.open('A');
      const base = await client.consent(true);
      const { records } = makeRecords();
      await client.save(base, records, base.selection);
      await client.whenIdle();
      expect(statuses.at(-1)).toEqual({ kind: 'saved' });
      expect(await client.readCopies()).toMatchObject({ copies: [], pending: [] });
      expect((await client.loadWinner()).kind).toBe('failed');
      expect(client.failed()).toBe(false);
      expect((await client.open('A')).records).toEqual(records);
      client.close();
    });

  it.each(['offline', 'expired', 'quota'] as const)(
    `local failure: ${adapter} remote %s and failed download leave retry available`,
    async issue => {
      const raw = createAdapter(adapter);
      const remote = new FakeRemote();
      const { client, statuses } = setupClient(raw, remote);
      await client.open('A');
      const base = await client.consent(true);
      const { records } = makeRecords();
      remote.next = issue;
      await client.save(base, records, base.selection);
      await client.whenIdle();
      const failedRead = vi.fn(async () => ({ kind: 'failed' as const, code: issue }));
      const memoryOnly = new Map();
      const reader = createLibraryClient({ clientId: 'tab', store: raw, memoryOnly,
        remote: { read: failedRead, publish: remote.publish.bind(remote) },
        createChangeId: () => 'unused' });
      await reader.open('A');
      expect(await reader.loadWinner()).toEqual({ kind: 'failed', code: issue });
      expect(failedRead).toHaveBeenCalledTimes(1);
      expect(getLocalFailure(memoryOnly, 'A')).toBeUndefined();
      expect(client.failed()).toBe(false);
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: issue });
      expect(canRetrySave(statuses.at(-1)!)).toBe(true);
      await client.retry();
      expect(statuses.at(-1)).toEqual({ kind: 'saved' });
      expect((await raw.readShared('A')).records).toEqual(records);
      client.close();
      reader.close();
    });
}
