import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import {
  advanceStoreSnapshot, createMemoryStore, InactiveOwnerError, MAX_RECORD_BYTES,
  readRecordKey, recordKey, type SaveStatus,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { checkAdoption, createGate } from './adoptionScene';
import { makeRecords, setupClient, startAccount } from './syncScene';

const deck = recordKey('deck', 'small');
const route = recordKey('route', 'route');
const saved = { kind: 'saved' } as const;
const offline = { kind: 'unsaved', code: 'offline' } as const;
const selection = { deckId: 'small', routeId: 'route', branchId: null };

for (const adapter of ['memory', 'IndexedDB']) {
  for (const failure of ['offline', 'conflict']) {
    it.each(['none', 'delayed success', 'delayed failure'])(
      `#3 C50/C54: ${adapter} adopts ${failure} with stale-library (older retry %s)`,
      async retry => {
        const database = adapter === 'IndexedDB'
          ? createIndexedDbStore('status', new IDBFactory()) : undefined;
        const store = database ?? createMemoryStore();
        const { client, remote } = setupClient(store);
        const { records, edit } = makeRecords();
        await client.open('A');
        const empty = await client.consent(true);
        await client.save(empty, records, empty.selection);
        await client.whenIdle();
        const started = createGate();
        const finish = createGate();
        let paused = false;
        const viewer = setupClient({ ...store, async read(...args) {
          const value = await store.read(...args);
          if (paused) {
            started.release();
            await finish.paused;
            if (retry === 'delayed failure') throw new Error('late status read failed');
          }
          return value;
        } }, remote, 'viewer');
        const stale = await viewer.client.open('A');
        checkAdoption(stale, records, viewer.statuses, saved);
        paused = retry !== 'none';
        const delayed = paused ? viewer.client.retry() : undefined;
        if (paused) {
          await started.paused;
          paused = false;
        }
        const recovery = await client.loadWinner();
        if (recovery.kind !== 'loaded') throw new Error(recovery.code);
        const base = recovery.snapshot;
        if (failure === 'conflict') {
          const winner = { ...records, [deck]: edit('deck', 'other device')[deck] };
          const device = advanceStoreSnapshot(base, winner, selection, 'device');
          expect((await remote.publish('A', device.pending[0])).kind).toBe('acknowledged');
        } else remote.next = 'offline';
        const replacement = { ...records, [deck]: edit('deck', failure)[deck] };
        await client.save(base, replacement, selection);
        await client.whenIdle();
        viewer.statuses.length = 0;
        const refused = await viewer.client.save(stale, edit('route', 'obsolete'), selection);
        expect(refused.refusal?.code).toBe('stale-library');
        const status: SaveStatus = failure === 'offline' ? offline
          : { kind: 'conflict', keys: [deck] };
        const requests = failure === 'offline' ? ['tab-1', 'tab-2'] : ['tab-1', 'device', 'tab-2'];
        const submitted = () => remote.requests.map(row => row.change.id);
        checkAdoption(refused, replacement, viewer.statuses, status);
        expect(submitted()).toEqual(requests);
        finish.release();
        await delayed;
        checkAdoption(refused, replacement, viewer.statuses, status);
        expect(viewer.statuses).not.toContainEqual(saved);
        await viewer.client.retry();
        checkAdoption(refused, replacement, viewer.statuses, failure === 'offline' ? saved : status);
        if (failure === 'conflict') expect(viewer.statuses).not.toContainEqual(saved);
        expect(submitted()).toEqual(failure === 'offline' ? [...requests, 'tab-2'] : requests);
        await database?.close();
      });
  }
}

it('initial open, owner restoration, selection and consent expose the same offline value and retry',
  async () => {
    const { client, remote, base, edit, store } = await startAccount();
    remote.next = 'offline';
    const records = edit('route', 'offline');
    await client.save(base, records, selection);
    await client.whenIdle();
    const viewer = setupClient(store, remote, 'other');
    checkAdoption(await viewer.client.open('A'), records, viewer.statuses, offline);
    checkAdoption(await viewer.client.open('B'), {}, viewer.statuses, { kind: 'localOnly' });
    checkAdoption(await viewer.client.open('A'), records, viewer.statuses, offline);
    viewer.statuses.length = 0;
    checkAdoption(await viewer.client.select(base.selection), records, viewer.statuses, offline);
    checkAdoption(await viewer.client.consent(false), records, viewer.statuses,
      { kind: 'unsaved', code: 'consent' });
    const restored = await viewer.client.consent(true);
    await viewer.client.whenIdle();
    checkAdoption(restored, records, viewer.statuses, offline);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-2']);
  });

it('independent save merges the other offline value and keeps its retry until acknowledged',
  async () => {
    const { client, remote, base, edit, store, statuses } = await startAccount();
    const other = setupClient(store, remote, 'other').client;
    const opened = await other.open('A');
    const environment = recordKey('environment', 'environment');
    const independent = { ...base.records, [environment]: edit('environment', 'pending')[environment] };
    remote.next = 'offline';
    await other.save(opened, independent, selection);
    await other.whenIdle();
    const renamed = { ...base.records, [route]: edit('route', 'accepted')[route] };
    const merged = await client.save(base, renamed, selection);
    await client.whenIdle();
    const expected = { ...independent, [route]: renamed[route] };
    checkAdoption(merged, expected, statuses, offline);
    expect(statuses).not.toContainEqual(saved);
    await client.retry();
    checkAdoption(merged, expected, statuses, saved);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'other-1', 'tab-2', 'other-1']);
  });

it.each(['current', 'other'])(
  'recovery in the %s tab adopts the winner, then copy removal adopts a new retryable value',
  async source => {
    const { client, remote, store, base, edit, statuses } = await startAccount();
    const other = setupClient(store, remote, 'other').client;
    await other.open('A');
    const local = edit('route', 'never published');
    remote.next = 'offline';
    const pending = await client.save(base, local, selection);
    await client.whenIdle();
    checkAdoption(pending, local, statuses, offline);
    const result = await (source === 'current' ? client : other).loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    const winner = source === 'current' ? result.snapshot : await client.select(base.selection);
    checkAdoption(winner, base.records, statuses, saved);
    expect(winner.pending).toEqual([]);
    const next = edit('route', 'next');
    remote.next = 'offline';
    await other.save(result.snapshot, next, selection);
    await other.whenIdle();
    const removed = await client.removeConflict('tab-2');
    checkAdoption(removed, next, statuses, offline);
    expect(await client.listConflicts()).toEqual([]);
    await client.retry();
    checkAdoption(removed, next, statuses, saved);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-2', 'other-1', 'other-1']);
  });

it('receipt refresh pairs the acknowledged value with saved and no retry without resubmitting',
  async () => {
    const { client, remote, base, edit, statuses } = await startAccount();
    const local = edit('route', 'accepted');
    remote.next = 'lost';
    const pending = await client.save(base, local, selection);
    await client.whenIdle();
    checkAdoption(pending, local, statuses, offline);
    const result = await client.refreshReceipts();
    if (result.kind !== 'loaded') throw new Error(result.code);
    checkAdoption(result.snapshot, local, statuses, saved);
    expect(result.snapshot.pending).toEqual([]);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-2']);
  });

it.each(['deletion-pending', 'record-too-large'])(
  '%s adopts the other offline edit with retry and no rejected submission',
  async code => {
    const { client, remote, base, edit, store, statuses } = await startAccount();
    const other = setupClient(store, remote, 'other').client;
    const opened = await other.open('A');
    remote.next = 'offline';
    const latest = edit('route', 'pending');
    await other.save(opened, latest, selection);
    await other.whenIdle();
    const result = code === 'deletion-pending'
      ? await client.save(base, edit('deletion', 'second'), selection, { kind: 'route', id: 'route' })
      : await client.save(base, { ...base.records, [deck]: 'x'.repeat(MAX_RECORD_BYTES + 1) },
        selection);
    expect(result.refusal?.code).toBe(code);
    checkAdoption(result, latest, statuses, offline);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'other-1']);
    await client.retry();
    checkAdoption(result, latest, statuses, saved);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'other-1', 'other-1']);
  });

it.each(['invalid-record', 'route-edit-unavailable'])(
  '%s adopts the damaged replacement with neither retry nor saved',
  async code => {
    const { client, remote, base, edit, store, statuses } = await startAccount();
    const card = Object.keys(base.records).find(key => readRecordKey(key)?.kind === 'card')!;
    const broken = { ...base.records, [code === 'invalid-record' ? route : card]: 'unreadable' };
    await store.commit('A', 'other', base, broken, selection, 'damage');
    const refused = await client.save(base, edit('route', 'stale'), selection);
    expect(refused.refusal?.code).toBe(code);
    const damaged = { kind: 'unsaved', code: 'damaged' } as const;
    checkAdoption(refused, broken, statuses, damaged);
    await client.retry();
    checkAdoption(refused, broken, statuses, damaged);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
  });

it('an inactive owner refusal and a late upload cannot replace the current offline owner status',
  async () => {
    const { client, remote, base, edit, store, statuses } = await startAccount();
    const other = setupClient(store, remote, 'other').client;
    await other.open('B');
    const empty = await other.consent(true);
    const pending = edit('route', 'owner B');
    remote.next = 'offline';
    await other.save(empty, pending, selection);
    await other.whenIdle();
    const started = createGate();
    const finish = createGate();
    const publish = remote.publish.bind(remote);
    remote.publish = (owner, change) => {
      started.release();
      return publish(owner, change);
    };
    remote.wait = finish.paused;
    await client.save(base, edit('route', 'owner A'), selection);
    const upload = client.whenIdle();
    await started.paused;
    const visible = await client.open('B');
    checkAdoption(visible, pending, statuses, offline);
    const before = statuses.length;
    await expect(client.save(base, base.records, selection)).rejects.toThrow(InactiveOwnerError);
    finish.release();
    await upload;
    expect(statuses).toHaveLength(before);
    checkAdoption(visible, pending, statuses, offline);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'other-1', 'tab-2']);
  });
