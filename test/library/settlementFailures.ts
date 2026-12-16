import { expect, it, onTestFinished } from 'vitest';
import {
  createLibraryClient, recordKey, type LibraryStore, type SaveStatus,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import {
  getLocalFailure, LocalStorageFailure, watchLocalFailures,
} from '../../src/library/localFailure';
import { createGate } from './adoptionScene';
import { prepareRecovery, type Connect } from './recoveryBoundaryScene';
import { checkExport } from './syncScene';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { createTabs } from './tabDelivery';

const route = recordKey('route', 'route');
const offline = { kind: 'failed', code: 'offline' } as const;
const quota = { kind: 'failed', code: 'quota', definitive: true } as const;

// サーバーが返した結果と端末での記録失敗を別々に数える。
function failWrites(store: LibraryStore, operation: 'settle' | 'retainReceipts',
  limit: number | 'until released') {
  let failed = 0;
  let released = false;
  function interrupt() {
    if (released || limit !== 'until released' && failed >= limit) return;
    failed++;
    throw new Error('Local transaction aborted');
  }
  const adapter: LibraryStore = {
    ...store,
    async settle(...args) {
      if (operation === 'settle' && args[3] === 'quota') interrupt();
      return store.settle(...args);
    },
    async retainReceipts(...args) {
      if (operation === 'retainReceipts') interrupt();
      return store.retainReceipts!(...args);
    },
  };
  return { adapter, failures: () => failed, release() { released = true; } };
}

export function testSettlementFailures(connect: Connect) {
  it.each([
    { returning: false, retried: false, positive: true },
    { returning: true, retried: false, positive: true },
    { returning: true, retried: true, positive: true },
    { returning: true, retried: false, positive: false },
  ])(
    'R2 #5 C66/C69/C71: both writes fail on a late reply (returning $returning, retried $retried, receipt $positive)',
    async ({ returning, retried, positive }) => {
      const { owner, other, base, store, edit, remote, submitted, checkIsolation, openClient } =
        await prepareRecovery(connect);
      const failure = failWrites(store, positive ? 'retainReceipts' : 'settle', 'until released');
      const memoryOnly = new Map();
      const started = createGate();
      const finish = createGate();
      const sent: string[] = [];
      const notifications: string[] = [];
      onTestFinished(watchLocalFailures(memoryOnly, () => {
        if (getLocalFailure(memoryOnly, owner)) notifications.push(owner);
      }));
      const client = createLibraryClient({ memoryOnly, store: failure.adapter, clientId: 'writer',
        createChangeId: () => 'X', remote: { ...remote, async publish(user, change) {
          sent.push(change.id);
          if (retried && sent.length === 1) return quota;
          started.release();
          await finish.paused;
          return positive ? remote.publish(user, change) : quota;
        } },
      });
      const local = edit('route', 'X');
      await client.save(await client.open(owner), local, base.selection);
      if (retried) {
        await client.whenIdle();
        expect((await store.readShared(owner)).pending[0].error).toBe('quota');
        void client.retry();
      }
      await started.paused;
      const old = client.whenIdle();
      const foreign = await client.open(other);
      if (returning) checkExport(await client.open(owner), local);
      finish.release();
      await old;
      expect(notifications).toEqual([owner]);
      expect(failure.failures()).toBe(2);
      expect(client.failed()).toBe(returning);
      const frozen = checkFrozen(memoryOnly, owner, local);
      expect(getLocalFailure(memoryOnly, other)).toBeUndefined();
      failure.release();
      if (returning) expect(await client.retry()).toBe(false);
      checkExport(await client.open(other), foreign.records);
      await expect(client.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, owner, local)).toEqual(frozen);
      const fresh = openClient('writer');
      expect(getChangeOutcome(await fresh.open(owner), 'X')).toBe('uncertain');
      const refreshed = await fresh.refreshReceipts();
      if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
      expect(getChangeOutcome(refreshed.snapshot, 'X')).toBe(positive ? 'acknowledged' : 'uncertain');
      expect(refreshed.snapshot.pending.map(change => change.id)).toEqual(positive ? [] : ['X']);
      checkExport(refreshed.snapshot, local);
      expect(sent).toEqual(retried ? ['X', 'X'] : ['X']);
      expect(submitted).toEqual(positive ? ['X'] : []);
      await checkIsolation();
    });

  it('R2 #6 C66/C69: the failed tab cannot flush its older quota over a peer’s offline result',
    async () => {
      const { first, second, barrier } = createTabs();
      const { owner, base, edit, remote, checkIsolation } = await prepareRecovery(connect, first.store);
      const { adapter, failures, release } = failWrites(first.store, 'settle', 'until released');
      const memoryOnly = new Map();
      const sent: string[] = [];
      const firstClient = createLibraryClient({ memoryOnly, store: adapter, clientId: 'writer',
        createChangeId: () => 'X', remote: { ...remote, async publish(_user, change) {
          sent.push(change.id);
          return quota;
        } },
      });
      const statuses: SaveStatus[] = [];
      const peer = createLibraryClient({ store: second.store, clientId: 'observer',
        onStatus: status => statuses.push(status), createChangeId: () => 'unused',
        remote: { ...remote, async publish(_user, change) {
          sent.push(change.id);
          return offline;
        } },
      });
      const opened = await firstClient.open(owner);
      onTestFinished(firstClient.subscribe(() => {}));
      await peer.open(owner);
      onTestFinished(peer.subscribe(() => {}));
      const local = edit('route', 'X');
      const initial = barrier();
      await firstClient.save(opened, local, base.selection);
      await firstClient.whenIdle();
      await initial();
      expect(failures()).toBe(2);
      const frozen = checkFrozen(memoryOnly, owner, local);
      const newer = barrier();
      await peer.retry();
      await newer();
      const latest = await second.store.readShared(owner);
      expect(latest.pending).toMatchObject([{ id: 'X', error: 'offline' }]);
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
      expect(canRetrySave(statuses.at(-1)!)).toBe(true);
      release();
      await expect(firstClient.refreshReceipts()).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await firstClient.retry()).toBe(false);
      await expect(firstClient.loadWinner()).rejects.toBeInstanceOf(LocalStorageFailure);
      await expect(firstClient.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, owner, local)).toEqual(frozen);
      expect(await first.store.readShared(owner)).toEqual(latest);
      checkExport(await peer.open(owner), local);
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
      expect(getChangeOutcome(latest, 'X')).toBe('uncertain');
      expect(sent).toEqual(['X', 'X']);
      expect(await remote.isAcknowledged(owner, 'X')).toBe(false);
      await checkIsolation();
    });

  it('R1 #5 C71: retry checks archived U and learns X succeeded before its receipt write fails',
    async () => {
      const { owner, store, remote, base, edit, checkIsolation, openClient } = await prepareRecovery(connect);
      const { adapter, failures, release } = failWrites(store, 'retainReceipts', 'until released');
      const ids = ['U', 'X'];
      const sent: string[] = [];
      const lookups: string[] = [];
      const statuses: SaveStatus[] = [];
      const memoryOnly = new Map();
      const client = createLibraryClient({ memoryOnly, store: adapter, clientId: 'writer',
        createChangeId: () => ids.shift()!, onStatus: status => statuses.push(status),
        remote: { ...remote, async publish(user, change) {
          sent.push(change.id);
          if (change.id === 'X') {
            expect((await remote.publish(user, change)).kind).toBe('acknowledged');
          }
          return offline;
        }, async isAcknowledged(user, id) {
          lookups.push(id);
          return remote.isAcknowledged(user, id);
        } },
      });
      const earlier = edit('environment', 'U');
      await client.save(await client.open(owner), earlier, base.selection);
      await client.whenIdle();
      const winner = await client.loadWinner();
      if (winner.kind !== 'loaded') throw new Error(winner.code);
      expect(winner.snapshot.unresolvedIds).toEqual(['U']);
      expect(lookups).toContain('U');
      const local = edit('route', 'X');
      await client.save(winner.snapshot, local, base.selection);
      await client.whenIdle();
      expect(sent).toEqual(['U', 'X']);
      expect(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'offline' });
      expect(lookups).not.toContain('X');
      await client.retry();
      expect(lookups).toContain('X');
      expect(failures()).toBe(2);
      expect(sent).toEqual(['U', 'X']);
      const frozen = checkFrozen(memoryOnly, owner, local, earlier);
      await expect(client.readCopies()).rejects.toBeInstanceOf(LocalStorageFailure);
      const copy = { id: 'U', outcome: 'uncertain', awaitingReceipt: true, records: earlier };
      release();
      expect(await client.retry()).toBe(false);
      expect(await restoreFrozen(memoryOnly, owner, local, earlier)).toEqual(frozen);
      expect(sent).toEqual(['U', 'X']);
      const fresh = openClient('writer');
      checkExport(await fresh.open(owner), local);
      expect((await fresh.refreshReceipts()).kind).toBe('loaded');
      const shared = await store.readShared(owner);
      expect(shared.pending).toEqual([]);
      expect(getChangeOutcome(shared, 'X')).toBe('acknowledged');
      checkExport(shared, local);
      expect(await fresh.readCopies()).toMatchObject({ pending: [], copies: [copy] });
      await checkIsolation();
    });

  it('R1 #4/#7 C70/C72: recovery delayed after archival cannot replace frozen X after settlement failure',
    async () => {
      const { owner, store, remote, base, edit, checkIsolation } = await prepareRecovery(connect);
      const { adapter, failures, release } = failWrites(store, 'settle', 'until released');
      const sent: string[] = [];
      const started = createGate();
      const archived = createGate();
      const deliverRefusal = createGate();
      const deliverRecovery = createGate();
      const memoryOnly = new Map();
      const client = createLibraryClient({ memoryOnly, clientId: 'writer', createChangeId: () => 'X',
        store: { ...adapter, async reconcile(...args) {
          const saved = await store.reconcile!(...args);
          archived.release();
          await deliverRecovery.paused;
          return saved;
        } },
        remote: { ...remote, async publish(_user, change) {
          sent.push(change.id);
          started.release();
          await deliverRefusal.paused;
          return quota;
        } },
      });
      const local = edit('route', 'X');
      await client.save(await client.open(owner), local, base.selection);
      await started.paused;
      const recovery = client.loadWinner();
      await archived.paused;
      expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
      deliverRefusal.release();
      await client.whenIdle();
      const frozen = checkFrozen(memoryOnly, owner, local);
      deliverRecovery.release();
      await expect(recovery).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(failures()).toBe(2);
      release();
      await expect(client.refreshReceipts()).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, owner, local)).toEqual(frozen);
      expect(await store.listConflicts(owner)).toMatchObject([
        { id: 'X', outcome: 'uncertain', awaitingReceipt: true, records: local },
      ]);
      checkExport(await store.readShared(owner), base.records);
      expect(sent).toEqual(['X']);
      await checkIsolation();
    });

  for (const ambiguous of [false, true]) {
    it.each([1, 2, 'until released'] as const)(
      `R1 #4 C65/C70: quota survives failed settlement writes (%s, earlier ambiguous: ${ambiguous})`,
      async count => {
        const { owner, other, base, store, edit, remote, checkIsolation, openClient } =
          await prepareRecovery(connect);
        const { adapter, failures, release } = failWrites(store, 'settle', count);
        const sent: string[] = [];
        const statuses: SaveStatus[] = [];
        const memoryOnly = new Map();
        const client = createLibraryClient({ memoryOnly, store: adapter, clientId: 'writer',
          createChangeId: () => 'X', onStatus: status => statuses.push(status),
          remote: { ...remote, async publish(user, change) {
            expect(user).toBe(owner);
            sent.push(change.id);
            return ambiguous && sent.length === 1 ? offline : quota;
          } },
        });
        const local = edit('route', 'X');
        const displayed = await client.save(await client.open(owner), local, base.selection);
        await client.whenIdle();
        if (ambiguous) {
          expect(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'offline' });
          expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
          await client.retry();
        }
        checkExport(displayed, local);
        expect(displayed.revisions[route]).toBe('X');
        if (count !== 1) {
          expect(failures()).toBe(2);
          const frozen = checkFrozen(memoryOnly, owner, local);
          release();
          expect(await client.retry()).toBe(false);
          await expect(client.loadWinner()).rejects.toBeInstanceOf(LocalStorageFailure);
          expect(getChangeOutcome(await client.open(other), 'X')).toBe('unsubmitted');
          await expect(client.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
          expect(await restoreFrozen(memoryOnly, owner, local)).toEqual(frozen);
          const restored = await openClient('writer').open(owner);
          checkExport(restored, local);
          expect(getChangeOutcome(restored, 'X')).toBe('uncertain');
          expect(sent).toEqual(ambiguous ? ['X', 'X'] : ['X']);
          expect(await remote.isAcknowledged(owner, 'X')).toBe(false);
          await checkIsolation();
          return;
        }
        expect(client.failed()).toBe(false);
        const expected = ambiguous ? 'uncertain' : 'rejected';
        const copy = { id: 'X', outcome: expected, awaitingReceipt: ambiguous, records: local };
        expect.soft(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'quota' });
        expect(canRetrySave(statuses.at(-1)!)).toBe(true);
        const recovery = await client.loadWinner();
        if (recovery.kind !== 'loaded') throw new Error(recovery.code);
        expect(failures()).toBe(1);
        expect(recovery.archivedChangeIds).toEqual(['X']);
        expect(recovery.copies).toMatchObject([copy]);
        if (!ambiguous) expect(recovery.copies[0].rejectionReason).toBe('quota');
        expect(recovery.snapshot.submittedIds ?? []).toEqual([]);
        expect(recovery.snapshot.unresolvedIds).toEqual(ambiguous ? ['X'] : []);
        checkExport(recovery.snapshot, base.records);
        expect((await client.refreshReceipts()).kind).toBe('loaded');
        const reopened = await client.open(owner);
        expect(getChangeOutcome(reopened, 'X')).toBe(expected);
        expect((await client.readCopies()).copies).toMatchObject([copy]);
        expect(canRetrySave(statuses.at(-1)!)).toBe(false);
        expect(sent).toEqual(ambiguous ? ['X', 'X'] : ['X']);
        expect(await remote.isAcknowledged(owner, 'X')).toBe(false);
        await checkIsolation();
      });
  }

  for (const failDownload of [false, true]) {
    it.each([1, 2, 'until released'] as const)(
      `R1 #5 C71: a positive lookup survives failed receipt writes (%s, offline image: ${failDownload})`,
      async count => {
        const { owner, other, base, store, edit, remote, submitted, checkIsolation, openClient } =
          await prepareRecovery(connect);
        const { adapter, failures, release } = failWrites(store, 'retainReceipts', count);
        let holdImage = failDownload;
        const statuses: SaveStatus[] = [];
        const memoryOnly = new Map();
        const client = createLibraryClient({ memoryOnly, store: adapter, clientId: 'writer',
          createChangeId: () => 'X', onStatus: status => statuses.push(status),
          remote: { ...remote, async publish(user, change) {
            expect(await remote.publish(user, change)).toEqual({ kind: 'acknowledged', changeId: 'X' });
            return offline;
          }, async read(user) {
            return holdImage ? offline : remote.read(user);
          } },
        });
        const local = edit('route', 'X');
        await client.save(await client.open(owner), local, base.selection);
        await client.whenIdle();
        expect(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'offline' });
        expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
        if (count !== 1) {
          await expect(client.refreshReceipts()).rejects.toBeInstanceOf(LocalStorageFailure);
          const frozen = checkFrozen(memoryOnly, owner, local);
          expect(failures()).toBe(2);
          release();
          expect(await client.retry()).toBe(false);
          expect(getChangeOutcome(await client.open(other), 'X')).toBe('unsubmitted');
          await expect(client.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
          expect(await restoreFrozen(memoryOnly, owner, local)).toEqual(frozen);
          const fresh = openClient('writer');
          const restored = await fresh.open(owner);
          checkExport(restored, local);
          expect(getChangeOutcome(restored, 'X')).toBe('uncertain');
          const refresh = await fresh.refreshReceipts();
          if (refresh.kind !== 'loaded') throw new Error(refresh.code);
          expect(getChangeOutcome(refresh.snapshot, 'X')).toBe('acknowledged');
          expect(refresh.snapshot.pending).toEqual([]);
          expect(submitted).toEqual(['X']);
          await checkIsolation();
          return;
        }
        const refresh = await client.refreshReceipts();
        expect(client.failed()).toBe(false);
        const status = statuses.at(-1)!;
        expect.soft(canRetrySave(status)).toBe(false);
        if (refresh.kind === 'loaded') {
          expect(failDownload).toBe(false);
          expect(status).toEqual({ kind: 'saved' });
          expect(getChangeOutcome(refresh.snapshot, 'X')).toBe('acknowledged');
        } else {
          expect.soft(status).toMatchObject({ kind: 'unsaved', code: 'refresh' });
          expect((await client.readCopies()).pending).toMatchObject([
            { id: 'X', outcome: 'acknowledged', awaitingReceipt: false, records: local },
          ]);
        }
        holdImage = false;
        await client.retry();
        expect(submitted).toEqual(['X']);
        expect(failures()).toBe(1);
        const reopened = await client.open(owner);
        expect(reopened.pending).toEqual([]);
        expect(reopened.imagePendingIds ?? []).toEqual([]);
        expect(getChangeOutcome(reopened, 'X')).toBe('acknowledged');
        expect(reopened.revisions[route]).toBe('X');
        checkExport(reopened, local);
        expect(statuses.at(-1)).toEqual({ kind: 'saved' });
        expect(await remote.isAcknowledged(owner, 'X')).toBe(true);
        await checkIsolation();
      });
  }

  it.each([
    { reply: 'offline', outcome: 'uncertain', status: { kind: 'unsaved', code: 'offline' } },
    { reply: 'expired', outcome: 'rejected', status: { kind: 'unsaved', code: 'expired' } },
    { reply: 'acknowledged', outcome: 'acknowledged', status: { kind: 'unsaved', code: 'refresh' } },
    { reply: 'offline after peer acknowledgement', outcome: 'acknowledged', status: { kind: 'saved' } },
  ])(
    'R1 #6 C66/C69: a closed writer’s retry finishes with $reply after a quota refusal',
    async ({ reply, outcome, status }) => {
      const { first, second, barrier } = createTabs();
      const { owner, base, edit, remote, checkIsolation } = await prepareRecovery(connect, first.store);
      const started = createGate();
      const release = createGate();
      const sent: string[] = [];
      const history: SaveStatus[] = [];
      const writer = createLibraryClient({ store: first.store, clientId: 'writer',
        onStatus: status => history.push(status),
        createChangeId: () => 'X', remote: { ...remote, async publish(user, change) {
          expect(user).toBe(owner);
          sent.push(change.id);
          if (sent.length === 1) return quota;
          started.release();
          await release.paused;
          if (reply === 'acknowledged') return remote.publish(user, change);
          if (reply === 'expired') return { ...quota, code: 'expired' };
          return offline;
        } },
      });
      const statuses: SaveStatus[] = [];
      const observer = createLibraryClient({ store: second.store, remote, clientId: 'observer',
        createChangeId: () => 'unused', onStatus: status => statuses.push(status) });
      const opened = await writer.open(owner);
      const close = writer.subscribe(() => {});
      let view = await observer.open(owner);
      const stop = observer.subscribe(next => { view = next; });
      onTestFinished(stop);
      const local = edit('route', 'X');
      const initial = barrier();
      const pending = await writer.save(opened, local, base.selection);
      await writer.whenIdle();
      await initial();
      expect(history.at(-1)).toMatchObject({ kind: 'unsaved', code: 'quota' });
      expect(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'quota' });
      expect(getChangeOutcome(await second.store.readShared(owner), 'X')).toBe('rejected');
      checkExport(view, base.records);
      const dispatched = barrier();
      const retry = writer.retry();
      await started.paused;
      await dispatched();
      expect(history.at(-1)).toEqual({ kind: 'saving' });
      expect(getChangeOutcome(await second.store.readShared(owner), 'X')).toBe('uncertain');
      close();
      writer.close();
      await first.store.close();
      const acceptedByPeer = reply === 'offline after peer acknowledgement';
      if (acceptedByPeer) {
        expect((await remote.publish(owner, pending.pending[0])).kind).toBe('acknowledged');
        const result = await observer.refreshReceipts();
        if (result.kind !== 'loaded') throw new Error(result.code);
        view = result.snapshot;
        expect(statuses.at(-1)).toEqual({ kind: 'saved' });
      }
      const delivery = barrier();
      release.release();
      await retry;
      if (!acceptedByPeer) await delivery(true);
      const accepted = outcome === 'acknowledged';
      const shared = await second.store.readShared(owner);
      expect(shared.imagePendingIds ?? []).toEqual(reply === 'acknowledged' ? ['X'] : []);
      expect(statuses.at(-1)).toMatchObject(status);
      expect(canRetrySave(statuses.at(-1)!)).toBe(!accepted);
      expect(getChangeOutcome(shared, 'X')).toBe(outcome);
      expect(view.owner).toBe(owner);
      expect(view.revisions[route]).toBe(acceptedByPeer ? 'X' : 'seed');
      checkExport(view, acceptedByPeer ? local : base.records);
      expect(sent).toEqual(['X', 'X']);
      const reopened = await observer.open(owner);
      expect(statuses.at(-1)).toMatchObject(status);
      expect(getChangeOutcome(reopened, 'X')).toBe(outcome);
      checkExport(reopened, local);
      expect(await remote.isAcknowledged(owner, 'X')).toBe(accepted);
      await checkIsolation();
    });
}
