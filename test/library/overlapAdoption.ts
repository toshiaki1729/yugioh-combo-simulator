import { expect, it } from 'vitest';
import {
  MAX_RECORD_BYTES, recordKey, type LibraryRemote, type LibraryStore, type StoreSnapshot,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { LocalStorageFailure } from '../../src/library/localFailure';
import {
  environment, makeBarrier, offline, route, saved, seedAccount, selection, sending, watchClient,
  type Connect,
} from './overlap';
import { checkExport } from './syncScene';
import { checkFrozen, restoreFrozen } from './frozenInputs';

const paths = [
  'select', 'select with a failed status read', 'consent', 'selection-only save',
  'independent merge', 'deletion-pending',
  'record-too-large', 'stale-library', 'invalid-record', 'route-edit-unavailable',
  'removeConflict', 'negative receipt refresh', 'negative receipt refresh with transient read',
  'negative receipt refresh with failed reads',
  'initial open', 'owner restoration',
] as const;

const readFailures: Partial<Record<typeof paths[number], number>> = {
  'select with a failed status read': 1,
  'negative receipt refresh with transient read': 1,
  'negative receipt refresh with failed reads': 2,
};

// トランザクションは済ませ、呼び出し元への返却だけを止める。
export function delayOneResult(store: LibraryStore) {
  const result = makeBarrier();
  let armed = false;
  async function returnLater<Value>(request: Promise<Value>) {
    if (!armed) return request;
    armed = false;
    const value = await request;
    await result.hold();
    return value;
  }
  const delayed: LibraryStore = {
    ...store,
    read: (...args) => returnLater(store.read(...args)),
    select: (...args) => returnLater(store.select(...args)),
    consent: (...args) => returnLater(store.consent(...args)),
    commit: (...args) => returnLater(store.commit(...args)),
    removeConflict: (...args) => returnLater(store.removeConflict(...args)),
    reconcile: (...args) => returnLater(store.reconcile!(...args)),
  };
  return { delayed, result, arm: () => { armed = true; } };
}

export function testAdoptionOrder(connect: Connect) {
  for (const path of paths) {
    for (const accepted of [true, false]) {
      it.each(['result', 'upload'])(
        `C72: ${path} vs ${accepted ? 'acknowledged' : 'offline'} X, %s delivered first`,
        async first => {
          const { owner, service, store, records, base, edit } = await seedAccount(connect);
          const { delayed, arm, result } = delayOneResult(store);
          let failedReads = 0;
          const failures = readFailures[path] ?? 0;
          const read = delayed.read;
          delayed.read = async (...args) => {
            if (!failedReads) return read(...args);
            failedReads--;
            throw new Error('status read failed');
          };
          const submitted: string[] = [];
          const upload = makeBarrier();
          const remote: Required<LibraryRemote> = {
            read: service.read.bind(service),
            isAcknowledged: service.isAcknowledged.bind(service),
            async publish(user, change) {
              submitted.push(change.id);
              if (change.id === 'X') {
                await upload.hold();
                if (!accepted) return { kind: 'failed', code: 'offline' };
              }
              return service.publish(user, change);
            },
          };
          const opening = path === 'owner restoration' || path === 'initial open';
          const writer = watchClient(opening ? store : delayed, remote);
          const observer = opening ? watchClient(delayed, remote, 'viewer') : writer;
          const { client, show, displayed, statuses } = observer;
          const old = edit('environment', 'copy');
          if (path === 'removeConflict' || path === 'stale-library') {
            const pending = await store.commit(owner, 'author', base, old, selection, 'old');
            const archived = await store.reconcile!(owner, 'author', pending,
              { records, revisions: base.revisions, missing: [] }, () => true);
            expect(archived?.recovery?.archivedChangeIds).toEqual(['old']);
            checkExport({ ...base, records: archived!.recovery!.copies[0].records }, old);
          }
          const prior = await writer.client.open(owner);
          if (path === 'owner restoration') {
            show(await client.open(owner));
            show(await client.open('B'));
            expect(displayed().owner).toBe('B');
            expect(statuses.at(-1)).toEqual({ kind: 'localOnly' });
            checkExport(displayed(), {});
          }
          const damaged = path === 'invalid-record' || path === 'route-edit-unavailable';
          const local = damaged ? edit('environment', 'X') : edit('route', 'X');
          const pending = writer.show(await writer.client.save(prior, local, base.selection));
          await upload.entered;
          expect(writer.statuses.at(-1)).toEqual(sending);
          checkExport(writer.displayed(), local);
          expect(pending.revisions[damaged ? environment : route]).toBe('X');
          expect(submitted).toEqual(['X']);
          expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
          const broken = path === 'invalid-record' ? route : recordKey('card', 'route', '90001');
          if (damaged) {
            await store.commit(owner, 'other', pending, { ...local, [broken]: 'unreadable' },
              selection, 'damage');
          }

          async function start(): Promise<StoreSnapshot> {
            switch (path) {
              case 'initial open':
              case 'owner restoration': return client.open(owner);
              case 'select':
              case 'select with a failed status read': return client.select(selection);
              case 'consent': return client.consent(true);
              case 'selection-only save': return client.save(pending, local, selection);
              case 'independent merge': return client.save(prior, edit('environment', 'Y'), selection);
              case 'deletion-pending':
                return client.save(pending, edit('deletion', 'second'), selection,
                  { kind: 'route', id: 'route' });
              case 'stale-library': return client.save(base, old, selection);
              case 'invalid-record':
              case 'route-edit-unavailable': return client.save(prior, edit('route', 'stale'), selection);
              case 'record-too-large':
                return client.save(pending, { ...local, [environment]: 'x'.repeat(MAX_RECORD_BYTES + 1) },
                  selection);
              case 'removeConflict': return client.removeConflict('old');
              case 'negative receipt refresh':
              case 'negative receipt refresh with transient read':
              case 'negative receipt refresh with failed reads': {
                const refresh = await client.refreshReceipts();
                if (refresh.kind !== 'loaded') throw new Error(refresh.code);
                return refresh.snapshot;
              }
            }
          }

          const merge = path === 'independent merge';
          const expected = { ...local };
          if (merge) expected[environment] = edit('environment', 'Y')[environment];
          if (damaged) expected[broken] = 'unreadable';
          const held = { kind: 'unsaved', code: 'damaged' } as const;
          const end = accepted ? (damaged ? held : saved) : offline;
          const submitting = opening ? { kind: 'unsaved', code: 'pending' } : sending;
          const refusal = damaged || ['stale-library', 'deletion-pending', 'record-too-large'].includes(path)
            ? path : undefined;
          const requests = merge ? ['X', 'Y'] : ['X'];
          function checkView() {
            const view = displayed();
            expect(view.owner).toBe(owner);
            if (damaged) {
              expect(view.revisions[broken]).toBe('damage');
              expect(view.revisions[environment]).toBe('X');
            } else {
              expect(view.revisions[route]).toBe('X');
              expect(view.revisions[environment]).toBe(merge ? 'Y' : 'seed');
            }
            checkExport(view, expected);
          }
          async function checkSettlement() {
            const shared = await store.readShared(owner);
            const queued = accepted ? [] : ['X'];
            if (damaged) queued.push('damage');
            expect(shared.pending.map(change => change.id)).toEqual(queued);
            expect(getChangeOutcome(shared, 'X')).toBe(accepted ? 'acknowledged' : 'uncertain');
            if (merge) expect(getChangeOutcome(shared, 'Y')).toBe('acknowledged');
            expect(submitted).toEqual(requests);
            checkExport(shared, expected);
          }
          arm();
          const operation = start().then(show);
          await result.entered;
          if (path === 'negative receipt refresh with failed reads') {
            if (first === 'upload') {
              upload.release();
              await writer.client.whenIdle();
              await checkSettlement();
              expect(statuses.at(-1)).toEqual(end);
            }
            failedReads = failures;
            result.release();
            await expect(operation).rejects.toBeInstanceOf(LocalStorageFailure);
            expect(failedReads).toBe(0);
            const frozen = checkFrozen(observer.memoryOnly, owner, local);
            upload.release();
            await client.whenIdle();
            expect(await client.retry()).toBe(false);
            expect(await restoreFrozen(observer.memoryOnly, owner, local)).toEqual(frozen);
            expect(submitted).toEqual(['X']);
            expect(await service.isAcknowledged(owner, 'X')).toBe(accepted);
            if (first === 'upload') await checkSettlement();
            writer.stop();
            return;
          }
          if (first === 'result') {
            failedReads = failures;
            result.release();
            await operation;
            checkView();
            expect(statuses.at(-1)).toEqual(submitting);
            expect(canRetrySave(statuses.at(-1)!)).toBe(opening);
            expect(submitted).toEqual(['X']);
          } else {
            upload.release();
            await writer.client.whenIdle();
            await checkSettlement();
            expect(writer.statuses.at(-1)).toEqual(end);
            failedReads = failures;
          }
          const index = statuses.length;
          result.release();
          upload.release();
          const delivered = await operation;
          expect(delivered.refusal?.code).toBe(refusal);
          if (path === 'select' || path === 'selection-only save' || path === 'select with a failed status read') {
            expect(failedReads).toBe(0);
            expect(delivered.selection).toEqual(selection);
          }
          await Promise.all([writer.client.whenIdle(), client.whenIdle()]);
          checkView();
          await checkSettlement();
          if (path === 'negative receipt refresh with transient read' && first === 'upload') {
            expect(delivered.pending.map(row => row.id)).toEqual(accepted ? [] : ['X']);
            expect(getChangeOutcome(delivered, 'X')).toBe(accepted ? 'acknowledged' : 'uncertain');
          }
          expect(statuses.at(-1)).toEqual(end);
          expect(canRetrySave(statuses.at(-1)!)).toBe(!accepted);
          if (first === 'upload') {
            for (const status of statuses.slice(index)) expect(status).toEqual(end);
          }
          expect(await client.listConflicts()).toEqual(path === 'stale-library'
            ? [expect.objectContaining({ id: 'old', records: old })] : []);
          expect(await service.isAcknowledged(owner, 'X')).toBe(accepted);
          expect(await service.isAcknowledged(owner, 'Y')).toBe(merge);
          if (opening) observer.stop();
          writer.stop();
        });
    }
  }
}
