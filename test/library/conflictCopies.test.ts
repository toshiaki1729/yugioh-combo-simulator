import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  encodeLibrary, exportLibrary, parseLibraryExport, readLibrary, recordKey, removeLibraryItem,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';
import { checkExport, makeRecords, setupClient, startAccount } from './syncScene';

const deck = recordKey('deck', 'small');
const deckUpdate = { outcome: 'unsubmitted', items: [{ key: deck, operation: 'update' }], awaitingReceipt: false };
const environment = recordKey('environment', 'environment');

it('publishes independent records from the losing tab and keeps its exact conflict export', async () => {
  const { client, remote, store, base, edit, read } = await startAccount();
  const second = setupClient(store, remote, 'second');
  const stale = await second.client.open('A');
  const winner = edit('deck', 'winner');
  await client.save(base, winner, base.selection);
  await client.whenIdle();
  const losing = edit('deck', 'loser');
  const local = await second.client.save(stale, losing, stale.selection);
  const separate = edit('environment', 'changed')[environment];
  const next = await second.client.save(local, { ...losing, [environment]: separate }, local.selection);
  await second.client.whenIdle();
  expect((await read()).records).toEqual({ ...winner, [environment]: separate });
  expect(remote.records.get(JSON.stringify(['A', environment]))).toBe(separate);
  expect(next.records[deck]).toBe(losing[deck]);
  expect((await second.read()).records[environment]).toBe(separate);
  const [copy] = await store.listConflicts('A');
  expect(copy).toEqual({ ...deckUpdate, id: 'second-1', clientId: 'second', records: losing });
  expect(await store.listConflicts('B')).toEqual([]);
  expect(await store.listConflicts(null)).toEqual([]);
  const latest = await second.client.removeConflict(copy.id);
  checkExport(latest, { ...winner, [environment]: separate });
  expect(latest.conflict).toBe(false);
  expect(await store.listConflicts('A')).toEqual([]);
});

it('keeps a remote loser exportable after another tab changes the same record', async () => {
  const { client, remote, store, base, edit } = await startAccount();
  remote.revisions.set(JSON.stringify(['A', deck]), 'other-device');
  const losing = edit('deck', 'loser');
  await client.save(base, losing, base.selection);
  await client.whenIdle();
  const second = setupClient(store, remote, 'second');
  const current = await second.client.open('A');
  const later = edit('deck', 'other tab');
  await second.client.save(current, later, current.selection);
  await second.client.whenIdle();
  client.close();
  checkExport(await client.open('A'), losing);
  expect((await second.read()).records).toEqual(later);
  expect(await store.listConflicts('A')).toEqual([
    { ...deckUpdate, outcome: 'rejected', id: 'tab-2', clientId: 'tab', records: losing },
  ]);
});

it('offers every lost tab’s conflict after closing IndexedDB and opening with a new ID', async () => {
  const factory = new IDBFactory();
  const store = createIndexedDbStore('copies', factory);
  const { records, edit } = makeRecords();
  const empty = await store.read(null, 'one');
  const base = await store.commit(null, 'one', empty, records, empty.selection, 'seed');
  await store.commit(null, 'one', base, edit('deck', 'first'), base.selection, 'first');
  for (const id of ['two', 'three']) {
    await store.commit(null, id, base, edit('deck', id), base.selection, id);
  }
  await store.close();
  const fresh = createIndexedDbStore('copies', factory);
  const guest = setupClient(fresh, undefined, 'new');
  checkExport(await guest.client.open(null), edit('deck', 'first'));
  const copies = await fresh.listConflicts(null);
  expect(copies).toEqual(['two', 'three'].map(id => ({
    ...deckUpdate, id, clientId: id, records: edit('deck', id),
  })));
  await guest.client.removeConflict('two');
  expect(await fresh.listConflicts(null)).toEqual(copies.slice(1));
  checkExport(await fresh.read(null, 'one'), edit('deck', 'first'));
  checkExport(await fresh.read(null, 'two'), edit('deck', 'first'));
  checkExport(await fresh.read(null, 'three'), edit('deck', 'three'));
  await fresh.close();
});


it.each([
  { kind: 'deck', order: 'after loss2', remover: 'original' },
  { kind: 'route', order: 'after loss2', remover: 'other' },
  { kind: 'environment', order: 'before loss2', remover: 'original' },
  { kind: 'deletion', order: 'after removal', remover: 'other' },
] as const)('exports local loss2 from both clients after removing only loss1 ($kind, winner3 $order)',
  async ({ kind, order, remover }) => {
    const factory = new IDBFactory();
    const connect = () => createIndexedDbStore('lifetime', factory);
    const shared = connect();
    const local = connect();
    const winner = setupClient(shared, undefined, 'winner');
    const loser = setupClient(local, undefined, 'loser');
    const { records, edit } = makeRecords();
    const empty = await winner.client.open(null);
    const seed = await winner.client.save(empty, records, empty.selection);
    const stale = await loser.client.open(null);
    const initial = await winner.client.save(seed, edit(kind, 'winner1'), seed.selection);
    const loss1 = edit(kind, 'loss1');
    const loss2 = kind === 'deletion' ? edit(kind, 'second') : edit(kind, 'loss2');
    const winner3 = edit(kind, 'winner3');
    const advanceWinner = () => winner.client.save(initial, winner3, initial.selection);
    const first = await loser.client.save(stale, loss1, stale.selection);
    expect(first.isLocalConflict).toBe(true);
    if (order === 'before loss2') await advanceWinner();
    const second = await loser.client.save(first, loss2, first.selection);
    expect(second.isLocalConflict).toBe(true);
    if (order === 'after loss2') await advanceWinner();
    const [older, newer] = await loser.client.listConflicts();
    expect(older.records).toEqual(loss1);
    expect(newer.records).toEqual(loss2);
    expect(newer.id).not.toBe(older.id);
    const removing = remover === 'original' ? loser : winner;
    await removing.client.removeConflict(older.id);
    if (order === 'after removal') await advanceWinner();
    expect(loser.statuses.slice(1).every(status => status.kind === 'conflict')).toBe(true);
    winner.client.close();
    loser.client.close();
    await Promise.all([shared.close(), local.close()]);

    for (const id of ['loser', 'fresh']) {
      const store = connect();
      const reopened = setupClient(store, undefined, id);
      const visible = await reopened.client.open(null);
      checkExport(visible, id === 'loser' ? loss2 : winner3);
      expect(reopened.statuses.at(-1)?.kind).toBe(id === 'loser' ? 'conflict' : 'localOnly');
      const copies = await reopened.client.listConflicts();
      expect(copies.map(copy => copy.id)).toEqual([newer.id]);
      const text = valueOf(exportLibrary(copies[0].records, { appVersion: 'test', exportedAt: 'now' }));
      const parsed = valueOf(parseLibraryExport(text));
      expect(parsed.records).toEqual(loss2);
      const library = readLibrary(parsed.records);
      expect(library.problems).toEqual([]);
      if (kind === 'deletion') expect(library.routes).toHaveLength(0);
      if (kind === 'deck') expect(library.decks[0].name).toBe('loss2');
      if (kind === 'route') expect(library.routes[0].title).toBe('loss2');
      if (kind === 'environment') expect(library.environments[0].name).toBe('loss2');
      reopened.client.close();
      await store.close();
    }
  });

it.each(['deck', 'route'] as const)('keeps the pinned deck in a stale route edit after %s deletion',
  async kind => {
    const { store, base, edit } = await startAccount();
    const remove = valueOf(removeLibraryItem({ ...readLibrary(base.records), originals: base.records },
      { kind, id: kind === 'deck' ? 'small' : 'route' }, true));
    const removed = valueOf(encodeLibrary(remove));
    await store.commit('A', 'winner', base, removed, base.selection, 'deleted');
    const renamed = edit('route', 'new name');
    const losing = await store.commit('A', 'loser', base, renamed, base.selection, 'rename');
    expect(losing.conflict).toBe(true);
    checkExport(losing, renamed);
    expect(readLibrary(losing.records).routes[0].title).toBe('new name');
    checkExport(await store.readShared('A'), removed);
  });

it.each([true, false])('retains same-tab input across a remote refusal (late = %s)', async late => {
  const { store, base, edit } = await startAccount();
  const loss = edit('deck', 'first');
  let first = await store.commit('A', 'tab', base, loss, base.selection, 'first');
  if (!late) first = await store.settle('A', 'tab', 'first', 'conflict');
  const changed = edit('deck', 'newer');
  const saved = await store.commit('A', 'tab', first, changed, first.selection, 'second');
  checkExport(saved, changed);
  if (late) await store.settle('A', 'retrying-tab', 'first', 'conflict');
  checkExport(await store.read('A', 'tab'), changed);
  expect((await store.listConflicts('A'))[0]).toEqual({
    ...deckUpdate, outcome: 'rejected', id: 'first', clientId: 'tab', records: loss,
  });
});
