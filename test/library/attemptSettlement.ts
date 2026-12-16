import { expect, it } from 'vitest';
import {
  addLibraryRoute, createLibraryClient, encodeLibrary, readLibrary, recordKey,
  type PendingChange, type SaveStatus,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { createGate } from './adoptionScene';
import { prepareRecovery, type Connect } from './recoveryBoundaryScene';
import { checkExport } from './syncScene';

const deck = recordKey('deck', 'small');
const route = recordKey('route', 'route');
const environment = recordKey('environment', 'environment');

// C52 と同じ順序で、先に送った X を Y の基準版の検査直前に確定させる。
async function startSibling(connect: Connect) {
  const setup = await prepareRecovery(connect);
  const { base, store, owner, edit } = setup;
  const source = readLibrary(base.records);
  const book = fromSession(scene(undefined, [90004, 90003])).book;
  const extra = { ...source.routes[0], book };
  const first = valueOf(addLibraryRoute(source, { ...extra, id: 'held' }));
  const original = valueOf(encodeLibrary(first));
  const broken = { ...original, [recordKey('card', 'held', '90001')]: ' {' };
  const renamed = { ...broken, [route]: edit('route', 'good')[route] };
  const sibling = valueOf(addLibraryRoute(readLibrary(renamed), { ...extra, id: 'new' }));
  const final = valueOf(encodeLibrary(sibling));
  const next = await store.commit(owner, 'writer', base, original, base.selection, 'X');
  const creation = next.pending[0];
  expect(await store.startPublication!(owner, next, () => {}, 'X')).toBe(true);
  let local = await store.settle(owner, 'writer', 'X', 'offline');
  for (const [id, records] of [['damage', broken], ['rename', renamed], ['Y', final]] as const) {
    local = await store.commit(owner, 'writer', local, records, base.selection, id);
  }
  return { ...setup, creation, final };
}

export function testAttemptSettlement(connect: Connect) {
  it.each(['pending', 'archived'])(
    'C71: a failed local settlement of %s X never resubmits the acknowledged change', async phase => {
      const { owner, base, store, remote, edit, openClient, submitted } = await prepareRecovery(connect);
      const sent = createGate();
      const finish = createGate();
      let shouldFail = false;
      const writer = openClient('writer', {
        ...store,
        async settle(...args) {
          if (args[3] === 'saved' && !shouldFail) {
            shouldFail = true;
            throw new Error('local transaction aborted');
          }
          return store.settle(...args);
        },
      }, {
        ...remote,
        async publish(user, change) {
          sent.release();
          await finish.paused;
          return remote.publish(user, change);
        },
        async read(user) {
          if (shouldFail) return { kind: 'failed', code: 'offline' };
          return remote.read(user);
        },
      });
      const local = edit('route', 'X');
      await writer.save(await writer.open(owner), local, base.selection);
      await sent.paused;
      if (phase === 'archived') expect((await writer.loadWinner()).kind).toBe('loaded');
      finish.release();
      await writer.whenIdle();
      expect(shouldFail).toBe(true);
      const retained = await store.readShared(owner);
      expect(getChangeOutcome(retained, 'writer-edit')).toBe('acknowledged');
      expect(retained.imagePendingIds).toEqual(['writer-edit']);
      checkExport(retained, phase === 'archived' ? base.records : local);
      await writer.retry();
      expect(submitted).toEqual(['writer-edit']);
      shouldFail = false;
      await writer.retry();
      expect(submitted).toEqual(['writer-edit']);
      const refreshed = await store.readShared(owner);
      expect(refreshed.pending).toEqual([]);
      expect(refreshed.imagePendingIds).toEqual([]);
      expect(await writer.listConflicts()).toEqual([]);
      checkExport(refreshed, local);
    });

  it.each(['callback', 'lookup', 'winner'])(
    'C71: %s is acknowledged while the following image read is still held', async source => {
      const { owner, base, store, remote, edit, openClient } = await prepareRecovery(connect);
      const sent = createGate();
      const publish = createGate();
      const reading = createGate();
      const download = createGate();
      let isHeld = false;
      let pending!: PendingChange;
      const dispatched: string[] = [];
      const writer = openClient('writer', store, {
        ...remote,
        async publish(user, change) {
          pending = change;
          dispatched.push(change.id);
          sent.release();
          await publish.paused;
          const result = await remote.publish(user, change);
          if (source !== 'callback') return { kind: 'failed', code: 'offline' };
          return result;
        },
        async read(user) {
          if (isHeld) {
            reading.release();
            await download.paused;
          }
          return remote.read(user);
        },
      });
      const local = edit('route', 'published X');
      await writer.save(await writer.open(owner), local, base.selection);
      await sent.paused;
      const recovery = await writer.loadWinner();
      if (recovery.kind !== 'loaded') throw new Error(recovery.code);
      isHeld = true;
      publish.release();
      const result = writer.whenIdle().then(() => {
        if (source === 'winner') return writer.loadWinner();
        if (source === 'lookup') return writer.refreshReceipts();
      });
      await reading.paused;
      const current = await store.readShared(owner);
      expect(current.imagePendingIds).toEqual([pending.id]);
      expect(getChangeOutcome(current, pending.id)).toBe('acknowledged');
      expect((await writer.readCopies()).copies).toMatchObject([
        { id: pending.id, outcome: 'acknowledged', awaitingReceipt: false },
      ]);
      checkExport(current, base.records);
      const later = { ...current.records, [environment]: edit('environment', 'Z')[environment] };
      await store.commit(owner, 'other', current, later, base.selection, 'Z');
      await store.settle(owner, 'other', 'Z', 'offline');
      download.release();
      if (source === 'winner') {
        expect((await result)?.kind).toBe('failed');
        checkExport(await store.readShared(owner), later);
        expect((await writer.refreshReceipts()).kind).toBe('loaded');
      } else await result;
      const final = await store.readShared(owner);
      expect(final.imagePendingIds ?? []).toEqual([]);
      expect(final.pending.map(row => row.id)).toEqual(['Z']);
      expect((await writer.readCopies()).copies).toEqual([]);
      checkExport(final, { ...later, [route]: local[route] });
      expect(dispatched).toEqual(['writer-edit']);
    });

  it.each(['quota', 'lookup offline', 'withdraw consent', 'ambiguous', 'close'])(
    'C65/C70: sibling conflict closes only its own attempt before X lookup, then %s',
    async timing => {
      const { owner, store, remote, creation, final, openClient } = await startSibling(connect);
      const attempts: (string | null | undefined)[] = [];
      const checks: boolean[] = [];
      const dispatches: string[] = [];
      const reader = openClient('reader');
      const writer = openClient('writer', store, {
        read: remote.read,
        async isAcknowledged(user, id) {
          const result = await remote.isAcknowledged(user, id);
          if (id !== 'X' || typeof result !== 'boolean') return result;
          checks.push(result);
          if (checks.length === 2) {
            if (timing === 'lookup offline') return { kind: 'failed', code: 'offline' };
            if (timing === 'withdraw consent') await store.consent(owner, 'reader', false);
            if (timing === 'close') writer.close();
          }
          return result;
        },
        async publish(user, change) {
          dispatches.push(change.id);
          if (change.id !== 'Y') return remote.publish(user, change);
          attempts.push(change.entries.find(row => row.key === deck)?.baseRevision);
          if (attempts.length === 1) {
            expect((await remote.publish(owner, creation)).kind).toBe('acknowledged');
            const result = await remote.publish(user, change);
            expect(result.kind).toBe('conflict');
            return result;
          }
          if (timing === 'ambiguous') return { kind: 'failed', code: 'offline' };
          return { kind: 'failed', code: 'quota', definitive: true };
        },
      });
      await writer.open(owner);
      await writer.consent(true);
      await writer.whenIdle();
      const retried = timing === 'quota' || timing === 'ambiguous';
      expect(attempts).toEqual(retried ? ['seed', 'X'] : ['seed']);
      expect(checks).toEqual([false, true]);
      const expected = timing === 'ambiguous' ? 'uncertain' : 'rejected';
      const local = await reader.open(owner);
      expect(getChangeOutcome(local, 'Y')).toBe(expected);
      checkExport(local, final);
      expect((await reader.loadWinner()).kind).toBe('loaded');
      for (const stage of ['recovery', 'refresh', 'restart']) {
        if (stage === 'refresh') expect((await reader.refreshReceipts()).kind).toBe('loaded');
        if (stage === 'restart') await reader.open(owner);
        const current = await store.readShared(owner);
        expect(current.pending).toEqual([]);
        expect(current.revisions[deck]).toBe('X');
        expect(getChangeOutcome(current, 'X')).toBe('acknowledged');
        expect(getChangeOutcome(current, 'Y')).toBe(expected);
        const { copies, unresolvedIds } = await reader.readCopies();
        expect(unresolvedIds).toEqual(expected === 'uncertain' ? ['Y'] : []);
        const copy = copies.find(row => row.id === 'Y')!;
        expect(copy).toMatchObject({ outcome: expected, awaitingReceipt: expected === 'uncertain' });
        if (timing === 'quota') expect(copy.rejectionReason).toBe('quota');
        checkExport({ ...current, records: copy.records }, final);
      }
      expect(dispatches).toEqual(retried ? ['rename', 'Y', 'Y'] : ['rename', 'Y']);
      expect(await remote.isAcknowledged(owner, 'Y')).toBe(false);
    });

  it.each(['callback', 'lookup', 'next lookup', 'pending', 'switch', 'closed callback'])(
    'C71: positive %s survives a failed refresh without changing the working image or losing exports',
    async timing => {
      const { owner, base, store, remote, edit, other, checkIsolation } = await prepareRecovery(connect);
      const sent = createGate();
      const finish = createGate();
      const dispatches: string[] = [];
      const reports: SaveStatus[] = [];
      let request!: PendingChange;
      let shouldFail = false;
      const client = createLibraryClient({ store, clientId: 'writer', createChangeId: () => 'X',
        onStatus: status => reports.push(status),
        remote: {
          async publish(user, change) {
            dispatches.push(change.id);
            request = change;
            sent.release();
            await finish.paused;
            if (!timing.includes('callback')) return { kind: 'failed', code: 'offline' };
            return remote.publish(user, change);
          },
          async read(user) {
            if (shouldFail) {
              if (timing === 'switch') await client.open(other);
              return { kind: 'failed', code: 'offline' };
            }
            return remote.read(user);
          },
          async isAcknowledged(user, id) {
            if (shouldFail && timing === 'next lookup' && id === 'Z') {
              return { kind: 'failed', code: 'offline' };
            }
            return remote.isAcknowledged(user, id);
          },
        },
      });
      const local = edit('route', 'X');
      await client.save(await client.open(owner), local, base.selection);
      await sent.paused;
      const idle = client.whenIdle();
      if (timing !== 'pending' && timing !== 'next lookup') {
        expect((await client.loadWinner()).kind).toBe('loaded');
      }
      const before = await store.readShared(owner);
      const newer = { ...before.records, [environment]: edit('environment', 'Z')[environment] };
      const pendingEdit = await store.commit(owner, 'other', before, newer, base.selection, 'Z');
      expect(await store.startPublication!(owner, pendingEdit, () => {}, 'Z')).toBe(true);
      const working = await store.settle(owner, 'other', 'Z', 'offline');
      shouldFail = true;
      if (timing === 'closed callback') client.close();
      finish.release();
      await idle;
      if (!timing.includes('callback')) {
        if (timing === 'lookup') {
          client.close();
          expect((await client.open(owner)).unresolvedIds).toEqual(['X']);
        }
        expect((await remote.publish(owner, request)).kind).toBe('acknowledged');
        if (timing === 'next lookup') {
          expect((await client.loadWinner()).kind).toBe('failed');
        } else {
          expect((await client.refreshReceipts()).kind).toBe('failed');
        }
      }
      const failed = await store.readShared(owner);
      expect(getChangeOutcome(failed, 'X')).toBe('acknowledged');
      expect(getChangeOutcome(failed, 'Z')).toBe('uncertain');
      expect(failed.imagePendingIds).toEqual(['X']);
      expect(failed.unresolvedIds ?? []).toEqual([]);
      expect(failed.pending.map(row => row.id)).toEqual(working.pending.map(row => row.id));
      expect(failed.revisions).toEqual(working.revisions);
      checkExport(failed, newer);
      const reopened = await client.open(owner);
      expect(reports.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
      expect(canRetrySave(reports.at(-1)!)).toBe(true); // Z
      expect(getChangeOutcome(reopened, 'X')).toBe('acknowledged');
      const { copies, pending } = await client.readCopies();
      const retained = [...copies, ...pending].find(row => row.id === 'X')!;
      expect(retained).toMatchObject({ outcome: 'acknowledged', awaitingReceipt: false });
      checkExport({ ...reopened, records: retained.records }, local);
      shouldFail = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const refreshed = await client.refreshReceipts();
        if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
        expect(refreshed.snapshot.imagePendingIds ?? []).toEqual([]);
        expect(refreshed.snapshot.pending.map(row => row.id)).toEqual(['Z']);
        expect(refreshed.copies).toEqual([]);
        checkExport(refreshed.snapshot, { ...newer, [route]: local[route] });
      }
      expect(dispatches).toEqual(['X']);
      await checkIsolation();
    });
}
