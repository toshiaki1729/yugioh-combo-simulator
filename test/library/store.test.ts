import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  deleteLibraryRoute, encodeLibrary, MAX_RECORD_BYTES, readLibrary, readRecordKey, recordKey,
  renameLibraryRoute,
} from '../../src/library';
import { createMemoryStore, type LibraryStore } from '../../src/library/store';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { roundTrip } from './roundTrip';

const owner = 'test-owner';
const client = 'tab';
const deck = recordKey('deck', 'deck');
const environment = recordKey('environment', 'environment');
const selection = { deckId: 'deck', routeId: 'route', branchId: 'branch' };

function createTestStore() {
  return createIndexedDbStore('test', new IDBFactory());
}

async function seed(store: LibraryStore, records: Record<string, string>) {
  const empty = await store.read(owner, client);
  return store.commit(owner, client, empty, records, selection, 'seed');
}

describe.each([createMemoryStore, createTestStore])('$name', createStore => {
  it('records only changed entries, retains deletion revisions and settles only the acknowledged ID',
    async () => {
      const store = createStore();
      const first = await seed(store, { [deck]: 'draft', [environment]: 'watch' });
      const second = await store.commit(owner, client, first,
        { ...first.records, [deck]: 'edited' }, selection, 'edit');
      const refused = await store.commit(owner, client, second, {}, selection, 'refused');
      expect(refused.refusal?.code).toBe('deletion-pending');
      expect(await store.readShared(owner)).toEqual(second);
      expect(await store.listConflicts(owner)).toEqual([]);
      expect(second.pending).toEqual([
        { id: 'seed', entries: [
          { key: deck, value: 'draft', baseRevision: null },
          { key: environment, value: 'watch', baseRevision: null },
        ] },
        { id: 'edit', entries: [{ key: deck, value: 'edited', baseRevision: 'seed' }] },
      ]);
      expect(await store.settle(owner, client, 'unknown', 'saved')).toEqual(second);
      const saved = await store.settle(owner, client, 'seed', 'saved');
      expect(saved.pending).toEqual(second.pending.slice(1));
      expect(await store.settle(owner, client, 'seed', 'offline')).toEqual(saved);
      expect(saved.records).toEqual(second.records);
      const edited = await store.settle(owner, client, 'edit', 'saved');
      const third = await store.commit(owner, client, edited, {}, selection, 'delete');
      const next = await store.commit(owner, client, third, { [deck]: 'new' }, selection, 'new');
      expect(next.pending).toEqual([
        { id: 'delete', entries: [
          { key: deck, value: null, baseRevision: 'edit' },
          { key: environment, value: null, baseRevision: 'seed' },
        ] },
        { id: 'new', restored: [deck], entries: [
          { key: deck, value: 'new', baseRevision: 'delete' },
        ] },
      ]);
      expect(await store.settle(owner, client, 'seed', 'offline')).toEqual(next);
    });

  it('keeps owner records, selection and consent separate and refuses a stale owner', async () => {
    const store = createStore();
    const first = await seed(store, { [deck]: 'account' });
    await store.consent(owner, client, true);
    const second = await store.read(null, client);
    expect(second).toMatchObject({ consent: false, records: {}, pending: [] });
    expect(second.selection.deckId).toBeNull();
    const refusal = await store.commit('null', client, first, { [deck]: 'leak' }, selection, 'bad');
    expect(refusal.refusal?.code).toBe('owner-changed');
    expect(await store.read('null', client)).toEqual({ ...second, owner: 'null' });
    expect(await store.read(owner, client)).toEqual({ ...first, consent: true });
  });

  it('merges independent records and rejects a record that would prevent export', async () => {
    const store = createStore();
    const first = await seed(store, { [deck]: 'before' });
    await store.commit(owner, client, first, { [deck]: 'after' }, selection, 'edit');
    const next = await store.commit(owner, 'other', first, { ...first.records,
      [environment]: 'new' }, selection, 'new');
    expect(next.conflict).toBe(false);
    expect(next.records).toEqual({ [deck]: 'after', [environment]: 'new' });
    const rejected = await store.commit(owner, client, next,
      { ...next.records, [deck]: 'x'.repeat(MAX_RECORD_BYTES + 1) }, selection, 'big');
    expect(rejected.refusal?.code).toBe('record-too-large');
    expect(await store.read(owner, client)).toEqual(next);
  });

  it.each([deck, recordKey('deck', 'second')])('returns the current client view on a size refusal for %s', async key => {
    const store = createStore();
    const base = await seed(store, { [deck]: 'base', [environment]: 'previous' });
    const winner = await store.commit(owner, 'other', base,
      { ...base.records, [deck]: 'winner' }, selection, 'winner');
    const loss = await store.commit(owner, client, base,
      { ...base.records, [deck]: 'loss' }, selection, 'loss');
    const shared = await store.commit(owner, 'other', winner,
      { ...winner.records, [environment]: 'updated' }, selection, 'independent');
    const current = await store.read(owner, client);
    const copies = await store.listConflicts(owner);
    expect(current.records).toEqual({ [deck]: 'loss', [environment]: 'updated' });
    const { refusal, ...visible } = await store.commit(owner, client, loss,
      { ...loss.records, [key]: 'x'.repeat(MAX_RECORD_BYTES + 1) }, selection, 'refused');
    expect(refusal?.code).toBe('record-too-large');
    expect(visible).toEqual(current);
    expect(await store.read(owner, client)).toEqual(current);
    expect(await store.readShared(owner)).toEqual(shared);
    expect(await store.listConflicts(owner)).toEqual(copies);
  });

  it('detects a stale base even when a deleted record was recreated byte for byte', async () => {
    const store = createStore();
    await seed(store, { [environment]: 'initial' });
    const original = await store.settle(owner, client, 'seed', 'saved');
    const deleted = await store.commit(owner, client, original, {}, selection, 'delete');
    const restored = await store.commit(owner, client, deleted, original.records, selection, 'restore');
    const stale = await store.commit(owner, 'other', original, { [environment]: 'draft' },
      selection, 'edit');
    expect(stale.conflictKeys).toEqual([environment]);
    expect(stale.pending.at(-1)?.entries[0].baseRevision).toBe('seed');
    expect(await store.read(owner, client)).toEqual(restored);
  });

  it.each([owner, null])('refuses stale edits after a card goes missing and checks deletion for %s',
    async account => {
      const store = createStore();
      const session = scene();
      const { records, id } = roundTrip(fromSession(session).book, session.catalog);
      const empty = await store.read(account, client);
      const first = await store.commit(account, client, empty, records, selection, 'seed');
      const broken = { ...records };
      delete broken[Object.keys(records).find(key => readRecordKey(key)?.kind === 'card')!];
      const damaged = await store.commit(account, 'other', first, broken, selection, 'damage');
      const library = readLibrary(records);
      const renamed = valueOf(renameLibraryRoute(library.routes[0], 'new title'));
      const stale = valueOf(encodeLibrary({ ...library, routes: [renamed] }));
      const result = await store.commit(account, client, first, stale, selection, 'rename');
      expect(result.refusal?.code).toBe('route-edit-unavailable');
      expect(await store.read(account, client)).toEqual(damaged);
      const removed = valueOf(encodeLibrary(deleteLibraryRoute(readLibrary(broken), id)));
      const deleted = await store.commit(account, client, damaged, removed, selection, 'remove');
      if (account !== null) {
        expect(deleted.refusal?.code).toBe('deletion-pending');
        expect(await store.readShared(account)).toEqual(damaged);
        expect(await store.listConflicts(account)).toEqual([]);
        return;
      }
      expect(deleted.records).toEqual(removed);
      expect(deleted.pending.at(-1)?.id).toBe('remove');
    });

  it.each([true, false])('does not orphan a new route across a simultaneous deck deletion (%s)',
    async deleteFirst => {
      const store = createStore();
      const session = scene();
      const { records } = roundTrip(fromSession(session).book, session.catalog);
      const deckOnly = valueOf(encodeLibrary({ ...readLibrary(records), routes: [] }));
      await seed(store, deckOnly);
      const initial = await store.settle(owner, client, 'seed', 'saved');
      const [winner, loser] = deleteFirst ? [{}, records] : [records, {}];
      const accepted = await store.commit(owner, client, initial, winner, selection, 'first');
      const result = await store.commit(owner, 'other', initial, loser, selection, 'second');
      if (deleteFirst) {
        expect(result.conflict).toBe(true);
        expect(result.records).toEqual(loser);
      } else {
        expect(result.refusal?.code).toBe('deletion-pending');
        expect(await store.listConflicts(owner)).toEqual([]);
      }
      expect(accepted.records).toEqual(winner);
      expect(await store.readShared(owner)).toEqual(accepted);
    });
});

it('serializes two IndexedDB clients and reopens each exact change in its own tab', async () => {
  const factory = new IDBFactory();
  const open = () => createIndexedDbStore('shared', factory);
  const first = open();
  const second = open();
  const before = await seed(first, { [deck]: 'initial' });
  const base = await second.read(owner, 'two');
  const [winner, loser] = await Promise.all([
    first.commit(owner, client, before, { [deck]: 'one' }, selection, 'winner'),
    second.commit(owner, 'two', base, { [deck]: 'two' }, selection, 'loser'),
  ]);
  expect(winner.conflict).toBe(false);
  expect(loser.conflictKeys).toEqual([deck]);
  expect(loser.pending.at(-1)).toEqual({ id: 'loser', error: 'conflict',
    entries: [{ key: deck, baseRevision: 'seed', value: 'two' }] });
  await first.close();
  await second.close();
  const fresh = open();
  expect(await fresh.read(owner, client)).toEqual(winner);
  expect(await fresh.read(owner, 'two')).toEqual(loser);
  expect(await fresh.read(owner, 'third')).toEqual(winner);
  await fresh.close();
});

it('rolls back the payload, selection and pending entry together after an IndexedDB abort',
  async () => {
    const store = createTestStore();
    const before = await seed(store, { [deck]: 'before' });
    const put = IDBObjectStore.prototype.put;
    const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
      function (this: IDBObjectStore, value, key) {
        const request = put.call(this, value, key);
        request.onsuccess = () => this.transaction.abort();
        return request;
      });
    try {
      await expect(store.commit(owner, client, before, { [deck]: 'after' },
        { ...selection, routeId: 'after' }, 'aborted')).rejects.toBeDefined();
    } finally {
      write.mockRestore();
    }
    expect(await store.read(owner, client)).toEqual(before);
    await store.close();
  });
