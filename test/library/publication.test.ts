import { expect, it } from 'vitest';
import {
  addLibraryRoute, createMemoryStore, encodeLibrary, importLibraryRecords, readLibrary,
  readRecordKey, recordKey, renameLibraryItem, type LibraryRecords,
} from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { checkExport, FakeRemote, makeRecords, setupClient } from './syncScene';

const deck = recordKey('deck', 'small');
const owner = 'A';

function publishedRecords(remote: FakeRemote) {
  return Object.fromEntries([...remote.records].map(([address, value]) => {
    const [user, key] = JSON.parse(address);
    expect(user).toBe(owner);
    return [key, value];
  }));
}

async function openDevice(remote: FakeRemote, id: string, records: LibraryRecords) {
  const device = setupClient(createMemoryStore(), remote, id);
  const blank = await device.read();
  await device.store.commit(owner, id, blank, records, blank.selection, 'seed');
  await device.client.open(owner);
  await device.client.consent(true);
  await device.client.whenIdle();
  const base = await device.read();
  return { ...device, base };
}

it.each([true, false])('rejects a stale remote deck deletion or route creation (delete first %s)',
  async deleteFirst => {
    const remote = new FakeRemote();
    const { records } = makeRecords();
    const draft = { [deck]: records[deck] };
    const creator = await openDevice(remote, 'creator', draft);
    const remover = await openDevice(remote, 'remover', draft);
    const [first, second] = deleteFirst ? [remover, creator] : [creator, remover];
    const [winner, loser] = deleteFirst ? [{}, records] : [records, {}];
    await first.client.save(first.base, winner, first.base.selection);
    await first.client.whenIdle();
    await second.client.save(second.base, loser, second.base.selection);
    await second.client.whenIdle();
    expect(first.statuses.at(-1)?.kind).toBe('saved');
    expect(second.statuses.at(-1)?.kind).toBe('conflict');
    checkExport(await second.read(), loser);
    expect(publishedRecords(remote)).toEqual(winner);
    const creation = remote.requests.find(row => row.change.id === 'creator-1')!;
    expect(creation.change.entries).toContainEqual({ key: deck, baseRevision: 'seed',
      value: draft[deck] });
  });

it('checks the parent deck revision locally when a stale tab creates a route', async () => {
  const { records, edit } = makeRecords();
  const store = createMemoryStore();
  const blank = await store.read(owner, 'first');
  const base = await store.commit(owner, 'first', blank, { [deck]: records[deck] },
    blank.selection, 'seed');
  const renamed = { [deck]: edit('deck', 'renamed')[deck] };
  await store.commit(owner, 'first', base, renamed, base.selection, 'rename');
  const stale = await store.commit(owner, 'other', base, records, base.selection, 'create');
  expect(stale.conflict).toBe(true);
  expect((await store.read(owner, 'first')).records).toEqual(renamed);
  checkExport(stale, records);
});

it('keeps a mixed import atomic locally and publishes the healthy route and later edits', async () => {
  const { client, remote, read, statuses } = setupClient();
  const { records } = makeRecords();
  const source = readLibrary(records);
  const copy = { ...source.routes[0], id: 'broken' };
  const both = valueOf(encodeLibrary({ ...source, routes: [copy, ...source.routes] }));
  const broken = recordKey('card', copy.id, '90001');
  const incoming = { ...both, [broken]: ' {' };
  await client.open(owner);
  const empty = await client.consent(true);
  const imported = valueOf(importLibraryRecords(empty.records, incoming));
  const saved = await client.save(empty, imported, empty.selection);
  checkExport(saved, incoming);
  await client.whenIdle();
  const local = await read();
  expect(readLibrary(local.records).lockedRoutes?.has(copy.id)).toBe(true);
  const healthy = Object.fromEntries(Object.keys(records).map(key => [key, imported[key]]));
  expect(publishedRecords(remote)).toEqual(healthy);
  expect(local.pending).toHaveLength(1);
  const [held] = local.pending;
  expect(held.entries.every(entry => readRecordKey(entry.key)?.scope === copy.id)).toBe(true);
  expect(held.entries.some(entry => entry.key === broken)).toBe(true);
  expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'damaged' });

  const renamed = valueOf(renameLibraryItem(readLibrary(local.records),
    { kind: 'route', id: 'route' }, 'renamed'));
  const edited = await client.save(local, valueOf(encodeLibrary(renamed)), local.selection);
  await client.whenIdle();
  expect(remote.requests.at(-1)?.change.entries.map(entry => entry.key))
    .toEqual([recordKey('route', 'route')]);
  const added = valueOf(addLibraryRoute(renamed, { ...source.routes[0], id: 'new' }));
  await client.save(edited, valueOf(encodeLibrary(added)), edited.selection);
  await client.whenIdle();
  await client.retry();
  const actual = readLibrary(publishedRecords(remote));
  expect(actual.problems).toEqual([]);
  expect(actual.routes.map(row => [row.id, row.title])).toEqual([
    ['route', 'renamed'], ['new', source.routes[0].title],
  ]);
  expect((await read()).pending).toEqual([held]);
  expect((await read()).records[broken]).toBe(incoming[broken]);
});

it('archives both routes of a mixed import when the healthy publication conflicts', async () => {
  const { client, remote, store } = setupClient();
  const source = readLibrary(makeRecords().records);
  const copy = { ...source.routes[0], id: 'broken' };
  const records = valueOf(encodeLibrary({ ...source, routes: [copy, ...source.routes] }));
  const incoming = { ...records, [recordKey('card', copy.id, '90001')]: ' {' };
  remote.revisions.set(JSON.stringify([owner, deck]), 'other-device');
  await client.open(owner);
  const empty = await client.consent(true);
  await client.save(empty, incoming, empty.selection);
  await client.whenIdle();
  const [conflict] = await store.listConflicts(owner);
  expect(conflict.records).toEqual(incoming);
  expect(readLibrary(conflict.records).lockedRoutes?.has(copy.id)).toBe(true);
});
