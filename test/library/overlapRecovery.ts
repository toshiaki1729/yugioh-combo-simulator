import { expect, it } from 'vitest';
import { advanceStoreSnapshot, type LibraryRemote, type SaveStatus } from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { LocalStorageFailure } from '../../src/library/localFailure';
import {
  environment, makeBarrier, offline, route, saved, seedAccount, selection, sending, watchClient,
  type Connect,
} from './overlap';
import { checkExport } from './syncScene';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { delayOneResult } from './overlapAdoption';

export function testRecoveryOrder(connect: Connect) {
  it.each(['acknowledged', 'quota'])(
    'C72 round 2 #7: X settles on the final read before winner delivery (%s)', async outcome => {
      const { owner, store, service, base, edit } = await seedAccount(connect);
      const local = edit('route', 'X');
      const pending = await store.commit(owner, 'writer', base, local, selection, 'X');
      await store.startPublication!(owner, pending, () => {}, 'X');
      const positive = outcome === 'acknowledged';
      let afterCommit = false;
      let firstRead = true;
      const reader = watchClient({ ...store, async reconcile(...args) {
        const next = await store.reconcile!(...args);
        afterCommit = true;
        return next;
      }, async read(...args) {
        if (afterCommit && !firstRead) {
          afterCommit = false;
          if (positive) {
            expect((await service.publish(owner, pending.pending[0])).kind).toBe('acknowledged');
            await store.retainReceipts!(owner, ['X']);
          } else await store.settle(owner, 'writer', 'X', 'quota', pending.pending[0]);
        }
        if (afterCommit) firstRead = false;
        return store.read(...args);
      } }, service, 'reader');
      reader.stop();
      await reader.client.open(owner);
      const result = await reader.client.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      const expected = positive ? 'acknowledged' : 'rejected';
      expect(result.archivedChangeIds).toEqual(['X']);
      expect(result.copies).toMatchObject([{ id: 'X', outcome: expected, awaitingReceipt: false }]);
      expect(getChangeOutcome(result.snapshot, 'X')).toBe(expected);
      expect(result.snapshot.unresolvedIds).toEqual([]);
      expect(result.snapshot.imagePendingIds ?? []).toEqual(positive ? ['X'] : []);
      checkExport(result.snapshot, base.records);
      expect(canRetrySave(reader.statuses.at(-1)!)).toBe(false);
    });

  for (const subscribed of [true, false]) {
    it.each(['archive', 'refusal', 'discard', 'acknowledgement'])(
      `C72 round 2 #7: delayed readCopies after peer %s (subscribed ${subscribed})`,
      async event => {
        const { owner, store, service, edit, records } = await seedAccount(connect);
        const submitted: string[] = [];
        const upload = makeBarrier();
        const copies = makeBarrier();
        const writer = watchClient(store, {
          read: service.read.bind(service),
          isAcknowledged: service.isAcknowledged.bind(service),
          async publish(user, change) {
            submitted.push(change.id);
            await upload.hold();
            if (event === 'acknowledgement') return service.publish(user, change);
            return { kind: 'failed', code: 'quota', definitive: true };
          },
        });
        const reader = watchClient({ ...store, async readCopies(...args) {
          const list = await store.readCopies!(...args);
          await copies.hold();
          return list;
        } }, service, 'reader');
        if (!subscribed) reader.stop();
        const local = edit('route', 'X');
        writer.show(await writer.client.save(await writer.client.open(owner), local, selection));
        await upload.entered;
        async function archive() {
          const result = await writer.client.loadWinner();
          if (result.kind !== 'loaded') throw new Error(result.code);
          writer.show(result.snapshot);
          expect(result.archivedChangeIds).toEqual(['X']);
          checkExport(writer.displayed(), records);
        }
        if (event !== 'archive') await archive();
        reader.show(await reader.client.open(owner));
        const delayed = reader.client.readCopies();
        await copies.entered;
        const settled = event === 'refusal' || event === 'acknowledgement';
        if (event === 'archive') await archive();
        if (event === 'discard') await writer.client.removeConflict('X');
        if (settled) {
          upload.release();
          await writer.client.whenIdle();
        }
        copies.release();
        const response = await delayed;
        upload.release();
        await writer.client.whenIdle();
        expect(response.pending).toEqual([]);
        expect(response.unresolvedIds).toEqual(settled ? [] : ['X']);
        if (event === 'archive' || event === 'refusal') {
          expect(response.copies).toMatchObject([{ id: 'X', records: local,
            awaitingReceipt: !settled, outcome: settled ? 'rejected' : 'uncertain' }]);
          if (settled) expect(response.copies[0].rejectionReason).toBe('quota');
        } else expect(response.copies).toEqual([]);
        const final = await store.readShared(owner);
        expect(final.pending).toEqual([]);
        const accepted = event === 'acknowledgement';
        checkExport(final, accepted ? local : records);
        expect(getChangeOutcome(final, 'X')).toBe(accepted ? 'acknowledged' : 'rejected');
        expect(await service.isAcknowledged(owner, 'X')).toBe(accepted);
        expect(submitted).toEqual(['X']);
        writer.stop();
        if (subscribed) reader.stop();
      });
  }

  for (const refresh of [false, true]) {
    for (const outcome of ['refused', 'discarded', 'acknowledged', 'awaiting image']) {
      it.each(['result', outcome === 'discarded' ? 'discard' : 'settlement'])(
        `C72 round 2 #7: ${refresh ? 'refresh' : 'winner'} copies after X is ${outcome}, %s first`,
        async first => {
          const { owner, store, service, edit, records } = await seedAccount(connect);
          const upload = makeBarrier();
          const submitted: string[] = [];
          const positive = outcome === 'acknowledged' || outcome === 'awaiting image';
          const awaitingImage = outcome === 'awaiting image';
          const needsImage = { kind: 'unsaved', code: 'refresh', canRetry: false } as const;
          const writer = watchClient(store, {
            async read(user) {
              if (awaitingImage) return { kind: 'failed', code: 'offline' };
              return service.read(user);
            },
            isAcknowledged: service.isAcknowledged.bind(service),
            async publish(user, change) {
              submitted.push(change.id);
              await upload.hold();
              if (positive) return service.publish(user, change);
              return { kind: 'failed', code: 'quota', definitive: true };
            },
          });
          const { delayed, arm, result } = delayOneResult(store);
          const reader = watchClient(delayed, service, 'reader');
          const local = edit('route', 'X');
          writer.show(await writer.client.save(await writer.client.open(owner), local, selection));
          await upload.entered;
          checkExport(writer.displayed(), local);
          expect(writer.statuses.at(-1)).toEqual(sending);
          expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
          reader.show(await reader.client.open(owner));
          if (refresh) {
            const response = await reader.client.loadWinner();
            if (response.kind !== 'loaded') throw new Error(response.code);
            expect(response.archivedChangeIds).toEqual(['X']);
            reader.show(response.snapshot);
          }
          arm();
          const returning = refresh ? reader.client.refreshReceipts() : reader.client.loadWinner();
          await result.entered;
          expect(await store.listConflicts(owner)).toMatchObject([
            { id: 'X', outcome: 'uncertain', awaitingReceipt: true, records: local },
          ]);

          async function deliver(firstEvent: 'none' | 'discard' | 'settlement') {
            result.release();
            const response = await returning;
            if (response.kind !== 'loaded') throw new Error(response.code);
            const view = reader.show(response.snapshot);
            const settled = firstEvent === 'settlement';
            const installed = settled && outcome === 'acknowledged';
            const settledOutcome = positive ? 'acknowledged' : 'rejected';
            const expected = settled ? settledOutcome : 'uncertain';
            expect(view.owner).toBe(owner);
            expect(view.revisions[route]).toBe(installed ? 'X' : 'seed');
            checkExport(view, installed ? local : records);
            expect(view.pending).toEqual([]);
            expect(getChangeOutcome(view, 'X')).toBe(expected);
            expect(view.imagePendingIds ?? []).toEqual(settled && awaitingImage ? ['X'] : []);
            expect(response.archivedChangeIds).toEqual(refresh ? [] : ['X']);
            expect(response.copies).toEqual(await store.listConflicts(owner));
            if (installed || firstEvent === 'discard') expect(response.copies).toEqual([]);
            else {
              expect(response.copies).toMatchObject([{ id: 'X', awaitingReceipt: !settled,
                outcome: expected, records: local }]);
              if (expected === 'rejected') expect(response.copies[0].rejectionReason).toBe('quota');
            }
            expect(reader.statuses.at(-1)).toEqual(settled && awaitingImage ? needsImage : saved);
            expect(canRetrySave(reader.statuses.at(-1)!)).toBe(false);
          }

          if (first === 'result') await deliver('none');
          if (outcome === 'discarded') {
            // 控えだけの変更も、変更 ID の結果が変わる前から反映する。
            await writer.client.removeConflict('X');
            if (first === 'discard') await deliver('discard');
          }
          upload.release();
          await writer.client.whenIdle();
          if (first === 'settlement') await deliver('settlement');
          const current = await store.readShared(owner);
          expect(getChangeOutcome(current, 'X')).toBe(positive ? 'acknowledged' : 'rejected');
          expect(current.unresolvedIds ?? []).toEqual([]);
          expect(current.pending).toEqual([]);
          expect(submitted).toEqual(['X']);
          expect(await service.isAcknowledged(owner, 'X')).toBe(positive);
          expect(reader.statuses.at(-1)).toEqual(awaitingImage ? needsImage : saved);
          expect(canRetrySave(reader.statuses.at(-1)!)).toBe(false);
          checkExport(reader.displayed(), outcome === 'acknowledged' ? local : records);
          writer.stop();
          reader.stop();
        });
    }
  }

  // 発端の X と他端末の W、その後の別タブの Y を独立に追う。
  it.each(['recovery', 'byte-identical recovery', 'same-record edit'])(
    'a delayed commit X cannot grant Y an unseen newer base after a peer %s',
    async action => {
      const { owner, store, service, base, edit } = await seedAccount(connect);
      const { delayed, arm, result } = delayOneResult(store);
      const submitted: string[] = [];
      const remote: Required<LibraryRemote> = {
        read: service.read.bind(service),
        isAcknowledged: service.isAcknowledged.bind(service),
        publish(user, change) {
          submitted.push(change.id);
          return service.publish(user, change);
        },
      };
      const author = watchClient(delayed, remote);
      const peer = watchClient(store, remote, 'peer', ['W']);
      const local = edit('route', 'X');
      const winner = action === 'byte-identical recovery' ? local : edit('route', 'W');
      const later = edit('route', 'Y');
      const prior = await author.client.open(owner);
      arm();
      const pending = author.client.saveWithOutcome(prior, local, selection);
      await result.entered;
      const current = await peer.client.open(owner);
      checkExport(current, local);
      expect(current.revisions[route]).toBe('X');
      expect(current.pending.map(row => row.id)).toEqual(['X']);
      expect(submitted).toEqual([]);
      const recovery = action !== 'same-record edit';
      if (recovery) {
        const device = advanceStoreSnapshot(base, winner, selection, 'W');
        expect((await service.publish(owner, device.pending[0])).kind).toBe('acknowledged');
        const loaded = await peer.client.loadWinner();
        if (loaded.kind !== 'loaded') throw new Error(loaded.code);
        expect(loaded.archivedChangeIds).toEqual(['X']);
        peer.show(loaded.snapshot);
      } else {
        peer.show(await peer.client.save(current, winner, selection));
      }
      await peer.client.whenIdle();
      checkExport(peer.displayed(), winner);
      expect(peer.statuses.at(-1)).toEqual(saved);
      expect(submitted).toEqual(recovery ? [] : ['X', 'W']);
      result.release();
      const original = author.show((await pending).snapshot);
      await author.client.whenIdle();
      expect(original.owner).toBe(owner);
      checkExport(original, local);
      expect(original.revisions[route]).toBe('X');
      expect(original.recoveryVersion).toBe(prior.recoveryVersion);
      expect(author.statuses.at(-1)).toEqual(recovery ? { kind: 'conflict', keys: [route] } : saved);
      expect(canRetrySave(author.statuses.at(-1)!)).toBe(false);
      const followUp = await author.client.saveWithOutcome(original, later, selection);
      await author.client.whenIdle();
      if (recovery) {
        expect(followUp.snapshot.refusal?.code).toBe('stale-library');
        checkExport(followUp.snapshot, winner);
      } else {
        expect(followUp.isConflict).toBe(true);
        checkExport(followUp.snapshot, later);
        expect(author.statuses.at(-1)).toEqual({ kind: 'conflict', keys: [route] });
      }
      const shared = await store.readShared(owner);
      checkExport(shared, winner);
      expect(shared.pending).toEqual([]);
      expect(shared.revisions[route]).toBe('W');
      expect(getChangeOutcome(shared, 'X')).toBe(recovery ? 'unsubmitted' : 'acknowledged');
      expect(getChangeOutcome(shared, 'Y')).toBe('unsubmitted');
      const copies = await author.client.listConflicts();
      expect(copies.map(copy => copy.id)).toEqual([recovery ? 'X' : 'Y']);
      checkExport({ ...shared, records: copies[0].records }, recovery ? local : later);
      expect(submitted).toEqual(recovery ? [] : ['X', 'W']);
      const server = await service.read(owner);
      if (server.kind !== 'loaded') throw new Error(server.code);
      expect(server.image.records).toEqual(winner);
      expect(server.image.revisions[route]).toBe('W');
      author.stop();
      peer.stop();
    });

  for (const receipt of [false, true]) {
    for (const accepted of [true, false]) {
      it.each(['result', 'upload'])(
        `overlap: ${receipt ? 'positive refresh' : 'winner recovery'} vs ${accepted ? 'acknowledged' : 'offline'} Y, %s first`,
        async first => {
          const { owner, store, service, base, edit } = await seedAccount(connect);
          const result = makeBarrier();
          const upload = makeBarrier();
          const submitted: string[] = [];
          const remote: Required<LibraryRemote> = {
            read: service.read.bind(service),
            isAcknowledged: service.isAcknowledged.bind(service),
            async publish(user, change) {
              expect(user).toBe(owner);
              submitted.push(change.id);
              if (change.id === 'X') {
                if (receipt) expect((await service.publish(user, change)).kind).toBe('acknowledged');
              } else {
                await upload.hold();
                if (accepted) return service.publish(user, change);
              }
              return { kind: 'failed', code: 'offline' };
            },
          };
          const author = watchClient({ ...store, async reconcile(...args) {
            const committed = await store.reconcile!(...args);
            await result.hold();
            return committed;
          } }, remote);
          const peer = watchClient({ ...store, async commit(...args) {
            if (args[0] === 'B') throw new Error('local storage unavailable');
            return store.commit(...args);
          } }, remote, 'peer', ['B1', 'Y']);
          const local = edit('route', 'X');
          const winner = edit('route', 'W');
          const volatile = edit('deck', 'B1');
          const independent = { ...winner, [environment]: edit('environment', 'Y')[environment] };
          function checkWinner(editor: typeof author, status: SaveStatus, retry: boolean) {
            const view = editor.displayed();
            expect(view.owner).toBe(owner);
            expect(view.revisions[route]).toBe('W');
            // 採用できるのは復旧を確定した時点か、それ以降の一貫した版だけ。
            expect(['seed', 'Y']).toContain(view.revisions[environment]);
            checkExport(view, view.revisions[environment] === 'Y' ? independent : winner);
            expect(editor.statuses.at(-1)).toEqual(status);
            expect(canRetrySave(editor.statuses.at(-1)!)).toBe(retry);
          }

          author.show(await author.client.open(owner));
          expect(author.statuses.at(-1)).toEqual(saved);
          checkExport(author.displayed(), base.records);
          const pending = author.show(await author.client.save(base, local, selection));
          await author.client.whenIdle();
          expect(author.statuses.at(-1)).toEqual(offline);
          expect(canRetrySave(author.statuses.at(-1)!)).toBe(true);
          expect(author.displayed().revisions[route]).toBe('X');
          checkExport(author.displayed(), local);
          expect(submitted).toEqual(['X']);
          expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
          const device = advanceStoreSnapshot(receipt ? pending : base, winner, selection, 'W');
          expect((await service.publish(owner, device.pending.at(-1)!)).kind).toBe('acknowledged');
          const loading = receipt ? author.client.refreshReceipts() : author.client.loadWinner();
          await result.entered;
          const committed = await store.readShared(owner);
          expect(committed.pending).toEqual([]);
          expect(getChangeOutcome(committed, 'X')).toBe(receipt ? 'acknowledged' : 'uncertain');
          checkExport(committed, winner);
          const blank = await peer.client.open('B');
          await expect(peer.client.save(blank, volatile, selection))
            .rejects.toBeInstanceOf(LocalStorageFailure);
          const frozen = checkFrozen(peer.memoryOnly, blank.owner, blank.records, volatile);
          expect(await peer.client.retry()).toBe(false);
          expect(submitted).toEqual(['X']);
          const recovered = peer.show(await peer.client.open(owner));
          checkWinner(peer, saved, false);
          async function deliver() {
            result.release();
            const response = await loading;
            if (response.kind !== 'loaded') throw new Error(response.code);
            author.show(response.snapshot);
            expect(response.archivedChangeIds).toEqual(receipt ? [] : ['X']);
          }
          if (first === 'result') {
            await deliver();
            checkWinner(author, saved, false);
          }
          peer.show(await peer.client.save(recovered, independent, selection));
          await upload.entered;
          checkWinner(peer, sending, false);
          expect(peer.displayed().revisions[environment]).toBe('Y');
          expect(submitted).toEqual(['X', 'Y']);
          expect(getChangeOutcome(await store.readShared(owner), 'Y')).toBe('uncertain');
          upload.release();
          await peer.client.whenIdle();
          const end = accepted ? saved : offline;
          checkWinner(peer, end, !accepted);
          const index = author.statuses.length;
          if (first === 'upload') await deliver();
          await Promise.all([author.client.whenIdle(), peer.client.whenIdle()]);
          checkWinner(author, end, !accepted);
          for (const status of author.statuses.slice(index)) expect(status).toEqual(end);
          const shared = await store.readShared(owner);
          checkExport(shared, independent);
          expect(shared.pending.map(row => row.id)).toEqual(accepted ? [] : ['Y']);
          expect(getChangeOutcome(shared, 'X')).toBe(receipt ? 'acknowledged' : 'uncertain');
          expect(getChangeOutcome(shared, 'Y')).toBe(accepted ? 'acknowledged' : 'uncertain');
          const copies = await author.client.listConflicts();
          expect(copies.map(row => row.id)).toEqual(receipt ? [] : ['X']);
          if (!receipt) checkExport({ ...shared, records: copies[0].records }, local);
          expect(submitted).toEqual(['X', 'Y']);
          expect(await service.isAcknowledged(owner, 'X')).toBe(receipt);
          expect(await service.isAcknowledged(owner, 'Y')).toBe(accepted);
          const published = await service.read(owner);
          if (published.kind !== 'loaded') throw new Error(published.code);
          expect(published.image.records).toEqual(accepted ? independent : winner);
          await expect(peer.client.open('B')).rejects.toBeInstanceOf(LocalStorageFailure);
          expect(await restoreFrozen(peer.memoryOnly, blank.owner, blank.records, volatile)).toEqual(frozen);
          expect(await store.readShared('B')).toEqual(blank);
          author.stop();
          peer.stop();
        });
    }
  }
}
