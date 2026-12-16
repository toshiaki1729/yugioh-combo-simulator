import { expect, it, onTestFinished } from 'vitest';
import {
  createLibraryClient, type SaveStatus,
} from '../../src/library';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { restoreFrozen } from './frozenInputs';
import { adapters, createAdapter } from './localFailureScene';
import { prepareRecovery, type Connect } from './recoveryBoundaryScene';
import { checkExport, makeRecords, setupClient } from './syncScene';

export function testLegacyStore(connect: Connect) {
  for (const adapter of adapters) {
    it.each(['acknowledged', 'offline'] as const)(
      `T138 R2 #9: intact ${adapter} settles %s at first idle`,
      async result => {
        const store = createAdapter(adapter);
        const owner = crypto.randomUUID();
        const remote = connect(owner);
        const requests: string[] = [];
        const statuses: SaveStatus[] = [];
        const client = createLibraryClient({ store, clientId: 'writer',
          createChangeId: () => 'X', onStatus: status => statuses.push(status),
          remote: { ...remote, async publish(user, change) {
            requests.push(change.id);
            if (result === 'offline' && requests.length === 1) {
              return { kind: 'failed', code: 'offline' };
            }
            return remote.publish(user, change);
          } },
        });
        onTestFinished(() => client.close());
        await client.open(owner);
        const initial = await client.consent(true);
        const { records } = makeRecords();
        statuses.length = 0;
        const submitted = await client.save(initial, records, initial.selection);
        checkExport(submitted, records);
        await client.whenIdle();
        expect(statuses).toContainEqual({ kind: 'saving' });
        expect(requests).toEqual(['X']);
        if (result === 'offline') {
          expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
          expect(canRetrySave(statuses.at(-1)!)).toBe(true);
          const queued = await store.readShared(owner);
          expect(queued.pending).toMatchObject([{ id: 'X', error: 'offline' }]);
          expect(await remote.isAcknowledged(owner, 'X')).toBe(false);
          await client.retry();
          expect(requests).toEqual(['X', 'X']);
        }
        expect(statuses.at(-1)).toEqual({ kind: 'saved' });
        expect(canRetrySave(statuses.at(-1)!)).toBe(false);
        const saved = await store.readShared(owner);
        expect(saved.pending).toEqual([]);
        checkExport(saved, records);
        expect(await remote.isAcknowledged(owner, 'X')).toBe(true);
        const published = await remote.read(owner);
        if (published.kind !== 'loaded') throw new Error(published.code);
        expect(published.image.records).toEqual(records);
        expect(new Set(Object.values(published.image.revisions))).toEqual(new Set(['X']));
      });

    it(`T138 R3 #7: intact ${adapter} never resubmits X after a receipt and failed image read`,
      async () => {
        const { owner, store, remote, edit, submitted } = await prepareRecovery(connect,
          createAdapter(adapter));
        const statuses: SaveStatus[] = [];
        const client = createLibraryClient({ store, clientId: 'writer', createChangeId: () => 'X',
          onStatus: status => statuses.push(status),
          remote: { ...remote,
            async publish(user, change) {
              expect(await remote.publish(user, change)).toEqual({ kind: 'acknowledged', changeId: 'X' });
              return { kind: 'failed', code: 'offline' };
            },
            async read() { return { kind: 'failed', code: 'offline' }; },
          },
        });
        onTestFinished(() => client.close());
        const base = await client.open(owner);
        const local = edit('deck', 'X');
        await client.save(base, local, base.selection);
        await client.whenIdle();
        expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
        expect(await client.refreshReceipts()).toEqual({ kind: 'failed', code: 'offline' });
        const refreshing = { kind: 'unsaved', code: 'refresh', canRetry: false };
        expect(statuses.at(-1)).toEqual(refreshing);
        const held = await store.readShared(owner);
        expect(held.imagePendingIds).toEqual(['X']);
        expect(getChangeOutcome(held, 'X')).toBe('acknowledged');
        checkExport(held, local);
        expect(await client.retry()).toBe(false);
        expect(submitted).toEqual(['X']);
        expect(statuses.at(-1)).toEqual(refreshing);
      });

    it(`T138 R3 #10: intact ${adapter} keeps pending X and Y after listConflicts and failed select`,
      async () => {
        const { owner, store, edit, base, selection } = await prepareRecovery(connect,
          createAdapter(adapter));
        const { client, memoryOnly } = setupClient({ ...store,
          async select() { throw new Error('storage unavailable'); },
        });
        onTestFinished(() => client.close());
        checkExport(await client.open(owner), base.records);
        const first = edit('route', 'X');
        const second = edit('route', 'Y');
        const earlier = await store.commit(owner, 'writer', base, first, selection, 'X');
        await store.commit(owner, 'writer', earlier, second, selection, 'Y');
        expect(await client.listPendingChanges()).toMatchObject([
          { id: 'X', records: first }, { id: 'Y', records: second },
        ]);
        expect(await client.listConflicts()).toEqual([]);
        await expect(client.select(selection)).rejects.toBeInstanceOf(LocalStorageFailure);
        await restoreFrozen(memoryOnly, owner, base.records, first, second);
      });
  }
}
