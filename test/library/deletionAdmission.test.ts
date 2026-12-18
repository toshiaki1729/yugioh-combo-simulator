import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import {
  createMemoryStore, encodeLibrary, readLibrary, readRecordKey, recordKey, updateLibraryWarnings,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';
import { addSibling, testDeletionAdmission } from './deletionAdmission';
import { missingCard } from './missingRecovery';
import { getEnvironmentRace } from './parentOrder';
import { FakeRemote, makeRecords } from './syncScene';

testDeletionAdmission(owner => {
  const remote = new FakeRemote();
  return {
    remote,
    async removeCard(raw) {
      const address = JSON.stringify([owner, missingCard]);
      expect(remote.records.get(address)).toBe(raw);
      remote.records.delete(address);
    },
  };
});

const route = { kind: 'route', id: 'route' } as const;
const deck = { kind: 'deck', id: 'small' } as const;
const environmentKey = recordKey('environment', 'environment');
const deckKey = recordKey('deck', deck.id);
const owner = 'signed-in';

async function prepareAccount() {
  const store = createMemoryStore();
  const blank = await store.read(owner, 'one');
  const records = valueOf(encodeLibrary(readLibrary(makeRecords().records)));
  await store.commit(owner, 'one', blank, records, blank.selection, 'initial');
  const base = await store.settle(owner, 'one', 'initial', 'saved');
  return { store, base, records };
}

it('permits a signed-out creation followed by a deletion while preserving local history', async () => {
  const store = createMemoryStore();
  const blank = await store.read(null, 'local');
  const { records, edit } = makeRecords();
  const created = await store.commit(null, 'local', blank, records, blank.selection, 'create');
  const removed = edit('deletion', 'second');
  const deleted = await store.commit(null, 'local', created, removed, blank.selection, 'delete');
  expect(deleted.refusal).toBeUndefined();
  expect(deleted.pending.map(row => row.id)).toEqual(['create', 'delete']);
  expect((await store.read(null, 'reopen')).records).toEqual(removed);
  expect(await store.listConflicts(null)).toEqual([]);
});

it.each(['deck', 'pinned version', 'saved card'] as const)(
  'checks an earlier %s edit across tabs before deleting a route', async kind => {
    const { store, base, records } = await prepareAccount();
    const pin = Object.keys(records).find(key => readRecordKey(key)?.kind === 'deckVersion')!;
    const keys = { deck: deckKey, 'pinned version': pin, 'saved card': missingCard };
    const key = keys[kind];
    const changed = { ...records, [key]: ' ' + records[key] };
    const pending = await store.commit(owner, 'one', base, changed, base.selection, 'edit');
    expect(pending.pending[0].entries.map(row => row.key)).toEqual([key]);
    const refused = await store.commit(owner, 'two', pending, changed, base.selection, 'delete', route);
    expect(refused.refusal).toMatchObject({ code: 'deletion-pending', path: ['pending', 'edit'] });
    expect(await store.readShared(owner)).toEqual(pending);
    expect(await store.listConflicts(owner)).toEqual([]);
  });

it('refuses an independent deck version deletion', async () => {
  const { store, base, records } = await prepareAccount();
  const pin = Object.keys(records).find(key => readRecordKey(key)?.kind === 'deckVersion')!;
  const next = { ...records };
  delete next[pin];
  const refused = await store.commit(owner, 'one', base, next, base.selection, 'remove');
  expect(refused.refusal?.code).toBe('stale-library');
  expect(await store.readShared(owner)).toEqual(base);
});

it('keeps a route confirmation valid across another tab’s sibling-only deck guard', async () => {
  const { store, base, records } = await prepareAccount();
  const both = addSibling(records);
  const queued = await store.commit(owner, 'one', base, both, base.selection, 'sibling');
  expect(queued.pending[0].guards).toEqual([deckKey]);
  const result = await store.commit(owner, 'two', base, records, base.selection, 'remove', route);
  expect(result.refusal).toBeUndefined();
  expect(result.pending.map(row => row.id)).toEqual(['sibling', 'remove']);
  const remaining = readLibrary(result.records);
  expect(remaining.problems).toEqual([]);
  expect(remaining.routes.map(row => row.id)).toEqual(['sibling']);
});

it('R5 #3: still detects a real deck revision preceding an unchanged sibling guard', async () => {
  const { store, base, records } = await prepareAccount();
  const { assignment } = getEnvironmentRace(base);
  await store.commit(owner, 'one', base, assignment.records, base.selection, 'assign');
  const confirmed = await store.settle(owner, 'one', 'assign', 'saved');
  await store.commit(owner, 'one', confirmed, records, base.selection, 'unassign');
  const changed = await store.settle(owner, 'one', 'unassign', 'saved');
  await store.commit(owner, 'one', changed, assignment.records, base.selection, 'reassign');
  const restored = await store.settle(owner, 'one', 'reassign', 'saved');
  const both = addSibling(restored.records);
  const queued = await store.commit(owner, 'one', restored, both, base.selection, 'open');
  expect(queued.pending[0].guards).toEqual([deckKey]);
  expect(queued.records[deckKey]).toBe(confirmed.records[deckKey]);
  const removed = { ...records };
  delete removed[environmentKey];
  const refused = await store.commit(owner, 'two', confirmed, removed, base.selection, 'delete');
  expect(refused.refusal?.code).toBe('stale-library');
  expect(await store.readShared(owner)).toEqual(queued);
  expect(await store.listConflicts(owner)).toEqual([]);
});

it('checks prior deck membership after a pending deletion has removed the route', async () => {
  const { store, base, records } = await prepareAccount();
  const pending = await store.commit(owner, 'one', base, records, base.selection, 'child', route);
  const refused = await store.commit(owner, 'two', pending, pending.records, base.selection, 'delete', deck);
  expect(refused.refusal).toMatchObject({ code: 'deletion-pending', path: ['pending', 'child'] });
  expect(await store.readShared(owner)).toEqual(pending);
  expect(await store.listConflicts(owner)).toEqual([]);
});

it('reports every touching import ID including the suspended child', async () => {
  const store = createMemoryStore();
  const blank = await store.read(owner, 'one');
  const mixed = { ...addSibling(makeRecords().records), [missingCard]: ' {' };
  const imported = await store.commit(owner, 'one', blank, mixed, blank.selection, 'import');
  expect(imported.pending.map(change => change.id)).toEqual(['import', 'import:1']);
  const held = await store.settle(owner, 'one', 'import:1', 'damaged');
  const refused = await store.commit(owner, 'two', held, mixed, blank.selection, 'delete', deck);
  expect(refused.refusal).toMatchObject({
    code: 'deletion-pending', path: ['pending', 'import', 'import:1'],
  });
  expect(await store.readShared(owner)).toEqual(held);
  expect(await store.listConflicts(owner)).toEqual([]);
});

it.each(['added', 'removed', 'deck deleted', 'added then removed'])(
  'refuses inferred environment deletion for a pending reference (%s)', async operation => {
    const { store, base, records } = await prepareAccount();
    const { assignment } = getEnvironmentRace(base);
    let pending = await store.commit(owner, 'one', base, assignment.records, base.selection, 'add');
    if (operation !== 'added') {
      const saved = operation === 'added then removed' ? pending
        : await store.settle(owner, 'one', 'add', 'saved');
      const confirmed = operation === 'deck deleted' ? deck : undefined;
      pending = await store.commit(owner, 'one', saved, records, base.selection, 'remove', confirmed);
    }
    const next = operation === 'deck deleted' ? {} : { ...records };
    delete next[environmentKey];
    const refused = await store.commit(owner, 'two', pending, next, base.selection, 'delete');
    const single = operation === 'added' ? 'add' : 'remove';
    const ids = operation === 'added then removed' ? ['add', 'remove'] : [single];
    expect(refused.refusal).toMatchObject({ code: 'deletion-pending', path: ['pending', ...ids] });
    expect(await store.readShared(owner)).toEqual(pending);
    expect(await store.listConflicts(owner)).toEqual([]);
  });

it('keeps an active losing edit in another tab in the admission check', async () => {
  const { store, base, records } = await prepareAccount();
  const key = recordKey('route', 'route');
  const rename = (name: string) => ({ ...records, [key]: makeRecords().edit('route', name)[key] });
  await store.commit(owner, 'one', base, rename('winner'), base.selection, 'winner');
  const saved = await store.settle(owner, 'one', 'winner', 'saved');
  const loss = await store.commit(owner, 'two', base, rename('loser'), base.selection, 'loser');
  expect(loss.conflict).toBe(true);
  const copies = await store.listConflicts(owner);
  expect(copies.map(copy => copy.id)).toEqual(['loser']);
  const refused = await store.commit(owner, 'one', saved, saved.records, saved.selection, 'delete', deck);
  expect(refused.refusal).toMatchObject({ code: 'deletion-pending', path: ['pending', 'loser'] });
  expect(await store.readShared(owner)).toEqual(saved);
  expect(await store.listConflicts(owner)).toEqual(copies);
});

it('removes the environment and all assigned settings in one accepted change', async () => {
  const { store, base } = await prepareAccount();
  const { assignment } = getEnvironmentRace(base);
  await store.commit(owner, 'one', base, assignment.records, base.selection, 'add');
  const saved = await store.settle(owner, 'one', 'add', 'saved');
  const library = readLibrary(saved.records);
  const unassigned = updateLibraryWarnings(library, {
    environments: [], decks: { small: { ...library.decks[0].warnings, environmentId: null } },
  });
  const next = valueOf(encodeLibrary(unassigned));
  const accepted = await store.commit(owner, 'one', saved, next, base.selection, 'delete');
  expect(accepted.refusal).toBeUndefined();
  expect(accepted.pending).toHaveLength(1);
  expect(accepted.pending[0].entries.map(row => row.key).sort()).toEqual([deckKey, environmentKey]);
  expect(readLibrary(accepted.records).problems).toEqual([]);
});

it.each(['delete first', 'pending edit first', 'acknowledged edit first', 'new child first'])(
  'revalidates a confirmed deck deletion inside shared IndexedDB (%s)', async order => {
    const database = new IDBFactory();
    const author = createIndexedDbStore('admission', database);
    const other = createIndexedDbStore('admission', database);
    onTestFinished(async () => {
      await author.close();
      await other.close();
    });
    const empty = await author.read(owner, 'one');
    const { records, edit } = makeRecords();
    await author.commit(owner, 'one', empty, records, empty.selection, 'initial');
    const confirmed = await author.settle(owner, 'one', 'initial', 'saved');
    const stale = await other.read(owner, 'two');
    const next = order === 'new child first' ? addSibling(records) : edit('route', 'changed');
    const remove = () => author.commit(owner, 'one', confirmed, records, empty.selection, 'delete', deck);
    const update = () => other.commit(owner, 'two', stale, next, empty.selection, 'edit');
    if (order === 'delete first') {
      const [deleted, later] = await Promise.all([remove(), update()]);
      expect(deleted.refusal).toBeUndefined();
      expect(deleted.records).toEqual({ [environmentKey]: records[environmentKey] });
      expect(later.conflict).toBe(true);
      expect(await other.readShared(owner)).toEqual(deleted);
      expect(await other.listConflicts(owner)).toMatchObject([{ id: 'edit', records: next }]);
      return;
    }
    if (order === 'pending edit first') {
      const [changed, refused] = await Promise.all([update(), remove()]);
      expect(refused.refusal?.code).toBe('deletion-pending');
      expect(await author.readShared(owner)).toEqual(changed);
      expect(await author.listConflicts(owner)).toEqual([]);
      return;
    }
    await update();
    const changed = await other.settle(owner, 'two', 'edit', 'saved');
    const refused = await remove();
    expect(refused.refusal?.code).toBe('stale-library');
    expect(await author.readShared(owner)).toEqual(changed);
    expect(await author.listConflicts(owner)).toEqual([]);
  });
