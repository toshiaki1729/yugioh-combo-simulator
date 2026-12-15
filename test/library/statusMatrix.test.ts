import { expect, it } from 'vitest';
import {
  addLibraryRoute, advanceStoreSnapshot, encodeLibrary, MAX_RECORD_BYTES, readLibrary, recordKey,
  type LibraryRecords, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { valueOf } from '../core/helpers/branchRoute';
import { checkAdoption } from './adoptionScene';
import { checkExport, setupClient, startAccount } from './syncScene';

const route = recordKey('route', 'route');
const card = recordKey('card', 'route', '90001');
const environment = recordKey('environment', 'environment');
const selection = { deckId: 'small', routeId: 'route', branchId: null };
const saved = { kind: 'saved' } as const;
const states = [
  { outcome: 'unsubmitted', status: { kind: 'unsaved', code: 'damaged' }, retry: false },
  { outcome: 'rejected', status: { kind: 'conflict', keys: [route] }, retry: false },
  { outcome: 'rejected', status: { kind: 'unsaved', code: 'damaged', canRetry: true }, retry: true },
  { outcome: 'uncertain', status: { kind: 'unsaved', code: 'offline' }, retry: true },
  { outcome: 'acknowledged', status: saved, retry: false },
] as const;

// X の保存結果には触れず、別の読み取れないルートに対する拒否を起こす。
function addUnreadableRoutes(initial: LibraryRecords, downloaded: LibraryRecords) {
  const source = readLibrary(initial);
  const broken = { ...source.routes[0], id: 'broken' };
  const normal = valueOf(encodeLibrary(valueOf(addLibraryRoute(source, broken))));
  const invalidHeader = recordKey('route', 'invalid');
  const brokenCard = recordKey('card', 'broken', '90001');
  const records = { ...normal, ...downloaded, [invalidHeader]: ' {', [brokenCard]: ' {' };
  return { records, invalidHeader, brokenCard };
}

for (const switchOwner of [false, true]) {
  for (const source of ['same', 'other']) {
    it.each(states)(
      `adoption matrix: $outcome ($status.kind, retry $retry), owner switch ${switchOwner}, recovery in ${source} tab`,
      async ({ outcome, status, retry }) => {
        const { client, store, remote, base, edit, statuses } = await startAccount();
        // 比較対象の X と別に、控えの削除で X の状態が変わらないことを確かめる。
        await client.save(base, { ...base.records, [card]: 'unreadable' }, selection);
        await client.whenIdle();
        const first = await client.loadWinner();
        if (first.kind !== 'loaded') throw new Error(first.code);
        const prior = first.snapshot;
        const other = setupClient(store, remote, 'other').client;
        const independent = await other.open('A');
        let local = edit('route', 'X');
        let winner = base.records;
        if (outcome === 'unsubmitted') {
          local = { ...local, [card]: ' {' };
        } else if (status.kind === 'conflict') {
          winner = edit('route', 'elsewhere');
          const rival = advanceStoreSnapshot(prior, winner, selection, 'device');
          expect((await remote.publish('A', rival.pending[0])).kind).toBe('acknowledged');
        } else if (outcome === 'rejected') {
          winner = { ...winner, [card]: ' {' };
          remote.records.set(JSON.stringify(['A', card]), winner[card]);
        } else if (outcome === 'uncertain') remote.next = 'offline';
        else winner = local;

        const id = 'tab-3';
        async function check(view: StoreSnapshot, records: LibraryRecords, expected: SaveStatus,
          canRetry: boolean, archived = false) {
          await client.whenIdle();
          async function checkCurrent(snapshot: StoreSnapshot) {
            checkAdoption(snapshot, records, statuses, expected);
            expect(canRetrySave(statuses.at(-1)!)).toBe(canRetry);
            expect(getChangeOutcome(await store.readShared('A'), id)).toBe(outcome);
            const { copies, pending, unresolvedIds } = await client.readCopies();
            if (archived) expect(unresolvedIds).toEqual(outcome === 'uncertain' ? [id] : []);
            const rows = archived ? copies : pending;
            const original = rows.find(change => change.id === id);
            if (outcome === 'acknowledged') {
              expect(await remote.isAcknowledged('A', id)).toBe(true);
              expect(snapshot.revisions[route]).toBe(id);
              expect([...copies, ...pending].some(change => change.id === id)).toBe(false);
            } else {
              expect(await remote.isAcknowledged('A', id)).toBe(false);
              expect(original).toMatchObject({ outcome, awaitingReceipt: outcome === 'uncertain' });
              checkExport({ ...snapshot, records: original!.records }, local);
            }
            if (archived) expect(pending.some(change => change.id === id)).toBe(false);
          }
          await checkCurrent(view);
          if (!switchOwner) return;
          checkAdoption(await client.open('B'), {}, statuses, { kind: 'localOnly' });
          expect(canRetrySave(statuses.at(-1)!)).toBe(false);
          expect(await client.readCopies()).toMatchObject({
            copies: [], pending: [], unresolvedIds: [],
          });
          await checkCurrent(await client.open('A'));
        }

        await check(await client.save(prior, local, selection), local, status, retry);
        await check(await client.open('A'), local, status, retry);
        await check(await client.select(base.selection), local, status, retry);
        const declined: SaveStatus = status.kind === 'conflict'
          ? status : { kind: 'unsaved', code: 'consent' };
        await check(await client.consent(false), local, declined, false);
        await check(await client.consent(true), local, status, retry);
        const refused = await client.save(base, edit('environment', 'obsolete'), selection);
        expect(refused.refusal?.code).toBe('stale-library');
        await check(refused, local, status, retry);
        const tooLarge = { ...local, [environment]: 'x'.repeat(MAX_RECORD_BYTES + 1) };
        const oversized = await client.save(refused, tooLarge, selection);
        expect(oversized.refusal?.code).toBe('record-too-large');
        await check(oversized, local, status, retry);
        if (outcome !== 'acknowledged') {
          const without = edit('deletion', 'second');
          const target = { kind: 'route', id: 'route' } as const;
          const blocked = await client.save(refused, without, selection, target);
          expect(blocked.refusal?.code).toBe('deletion-pending');
          await check(blocked, local, status, retry);
        }
        await check(await client.removeConflict('tab-2'), local, status, retry);
        expect((await client.listConflicts()).some(copy => copy.id === 'tab-2')).toBe(false);
        const independentlySaved = edit('environment', 'independent');
        const merged = await client.save(independent, independentlySaved, selection);
        const changed = { [environment]: independentlySaved[environment] };
        await check(merged, { ...local, ...changed }, status, retry);
        const checked = await client.refreshReceipts();
        if (checked.kind !== 'loaded') throw new Error(checked.code);
        await check(checked.snapshot, { ...local, ...changed }, status, retry);

        const result = await (source === 'same' ? client : other).loadWinner();
        if (result.kind !== 'loaded') throw new Error(result.code);
        const visible = source === 'same' ? result.snapshot : await client.select(selection);
        const downloaded = { ...winner, ...changed };
        await check(visible, downloaded, saved, false, true);
        const after = await client.refreshReceipts();
        if (after.kind !== 'loaded') throw new Error(after.code);
        await check(after.snapshot, downloaded, saved, false, true);
        await client.retry();
        const current = await client.open('A');
        await check(current, downloaded, saved, false, true);
        const { records, invalidHeader, brokenCard } = addUnreadableRoutes(base.records, downloaded);
        const corrupt = await store.commit('A', 'other', current, records, selection, 'damaged');
        const invalid = await client.save(corrupt, { ...records, [invalidHeader]: 'changed' }, selection);
        expect(invalid.refusal?.code).toBe('invalid-record');
        const held = { kind: 'unsaved', code: 'damaged' } as const;
        await check(invalid, records, held, false, true);
        const locked = await client.save(corrupt, { ...records, [brokenCard]: 'changed' }, selection);
        expect(locked.refusal?.code).toBe('route-edit-unavailable');
        await check(locked, records, held, false, true);
        const submitted = remote.requests.filter(request => request.change.id === id);
        expect(submitted).toHaveLength(outcome === 'unsubmitted' ? 0 : 1);
      });
  }
}
