import { expect, it, onTestFinished } from 'vitest';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { makeBarrier, route, watchClient } from './overlap';
import { prepareRecovery, type Connect } from './recoveryBoundaryScene';
import { checkExport } from './syncScene';
import { createTabs } from './tabDelivery';

export function testAttemptOrder(connect: Connect) {
  it.each(['lookup failure', 'repeated refusal'])(
    'R2 #4/#6 C65/C70: %s cannot close a different tab’s pending attempt',
    async ordering => {
      const { owner, store, queue, remote } = await prepareRecovery(connect);
      const pending = await queue();
      const change = pending.pending[0];
      const attempts: number[] = [];
      function start(attempt?: number) {
        if (attempt === undefined) throw new Error('missing dispatch order');
        attempts.push(attempt);
      }
      expect(await store.startPublication!(owner, pending, start, 'X')).toBe(true);
      expect(await store.startPublication!(owner, pending, start, 'X')).toBe(true);
      expect(attempts[1]).toBeGreaterThan(attempts[0]);
      if (ordering === 'lookup failure') await store.settle(owner, 'third', 'X', 'offline');
      const refuse = () => store.settle(owner, 'second', 'X', 'expired', change, false, attempts[1]);
      await refuse();
      if (ordering === 'repeated refusal') await refuse();
      expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
      const last = await store.settle(owner, 'first', 'X', 'quota', change, false, attempts[0]);
      expect(getChangeOutcome(last, 'X')).toBe('rejected');
      expect(last.pending).toMatchObject([{ id: 'X', error: 'expired' }]);
      expect(last.settled?.X).toBe('expired');
      expect(await remote.isAcknowledged(owner, 'X')).toBe(false);
      checkExport(last, pending.records);
    });

  it('R2 #4 C65/C70: a committed quota response held across A→B→A leaves lost X uncertain',
    async () => {
      const { owner, other, store, base, remote, edit, checkIsolation } =
        await prepareRecovery(connect);
      const held = makeBarrier();
      const sent: string[] = [];
      const writer = watchClient({ ...store, async settle(...args) {
        const result = await store.settle(...args);
        if (args[3] === 'quota') await held.hold();
        return result;
      } }, { ...remote, async publish(user, change) {
        sent.push(change.id);
        if (sent.length === 1) {
          expect(await remote.publish(user, change)).toEqual({ kind: 'acknowledged', changeId: 'X' });
          return { kind: 'failed', code: 'offline' };
        }
        return { kind: 'failed', code: 'quota', definitive: true };
      } });
      onTestFinished(writer.stop);
      const local = edit('route', 'X');
      await writer.client.save(await writer.client.open(owner), local, base.selection);
      await writer.client.whenIdle();
      expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
      const retry = writer.client.retry();
      await held.entered;
      expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
      expect((await writer.client.open(other)).owner).toBe(other);
      const returning = await writer.client.open(owner);
      expect(getChangeOutcome(returning, 'X')).toBe('uncertain');
      expect(writer.statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'quota' });
      checkExport(returning, local);
      expect((await writer.client.readCopies()).pending).toMatchObject([
        { id: 'X', outcome: 'uncertain', awaitingReceipt: true, records: local },
      ]);
      held.release();
      await retry;
      expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
      const refresh = await writer.client.refreshReceipts();
      if (refresh.kind !== 'loaded') throw new Error(refresh.code);
      expect(getChangeOutcome(refresh.snapshot, 'X')).toBe('acknowledged');
      expect(refresh.snapshot.pending).toEqual([]);
      expect(sent).toEqual(['X', 'X']);
      checkExport(refresh.snapshot, local);
      await checkIsolation();
    });

  it.each([
    { firstCode: 'quota', secondCode: 'offline', outcome: 'uncertain' },
    { firstCode: 'quota', secondCode: 'expired', outcome: 'rejected' },
    { firstCode: 'offline', secondCode: 'expired', outcome: 'uncertain' },
  ] as const)(
    'R2 #6 C66/C69: delayed successful $firstCode settlement cannot undo a newer $secondCode',
    async ({ firstCode, secondCode, outcome }) => {
      const { first, second, barrier } = createTabs();
      const { owner, remote, base, edit, checkIsolation } = await prepareRecovery(connect, first.store);
      const held = makeBarrier();
      const sent: string[] = [];
      const writer = watchClient({ ...first.store, async settle(...args) {
        await held.hold();
        return first.store.settle(...args);
      } }, { ...remote, async publish(_user, change) {
        sent.push(change.id);
        if (firstCode === 'offline') return { kind: 'failed', code: firstCode };
        return { kind: 'failed', code: firstCode, definitive: true };
      } });
      const peer = watchClient(second.store, { ...remote, async publish(_user, change) {
        sent.push(change.id);
        if (secondCode === 'offline') return { kind: 'failed', code: secondCode };
        return { kind: 'failed', code: secondCode, definitive: true };
      } }, 'peer');
      onTestFinished(writer.stop);
      onTestFinished(peer.stop);
      writer.show(await writer.client.open(owner));
      peer.show(await peer.client.open(owner));
      const dispatched = barrier();
      const local = edit('route', 'X');
      writer.show(await writer.client.save(writer.displayed(), local, base.selection));
      await held.entered;
      await dispatched();
      expect(sent).toEqual(['X']);
      const retried = barrier();
      await peer.client.retry();
      await retried();
      const expected = { kind: 'unsaved', code: secondCode };
      expect(peer.statuses.at(-1)).toEqual(expected);
      expect((await second.store.readShared(owner)).pending[0].error).toBe(secondCode);
      const settled = barrier();
      held.release();
      await writer.client.whenIdle();
      await settled();
      for (const editor of [writer, peer]) {
        expect(editor.statuses.at(-1)).toEqual(expected);
        expect(canRetrySave(editor.statuses.at(-1)!)).toBe(true);
        expect(editor.displayed().owner).toBe(owner);
      }
      expect(writer.displayed().revisions[route]).toBe('X');
      expect(peer.displayed().revisions[route]).toBe('seed');
      checkExport(writer.displayed(), local);
      checkExport(peer.displayed(), base.records);
      expect(sent).toEqual(['X', 'X']);
      const shared = await second.store.readShared(owner);
      expect(shared.pending).toMatchObject([{ id: 'X', error: secondCode }]);
      expect(getChangeOutcome(shared, 'X')).toBe(outcome);
      const reopened = await writer.client.open(owner);
      expect(writer.statuses.at(-1)).toEqual(expected);
      expect(getChangeOutcome(reopened, 'X')).toBe(outcome);
      checkExport(reopened, local);
      const winner = await peer.client.loadWinner();
      if (winner.kind !== 'loaded') throw new Error(winner.code);
      expect(winner.copies).toMatchObject([{ id: 'X', outcome, records: local }]);
      if (outcome === 'rejected') expect(winner.copies[0].rejectionReason).toBe(secondCode);
      expect(await remote.isAcknowledged(owner, 'X')).toBe(false);
      await checkIsolation();
    });
}
