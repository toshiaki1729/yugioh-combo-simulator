import { expect, it } from 'vitest';
import {
  addLibraryRoute, advanceStoreSnapshot, createLibraryClient, createMemoryStore, encodeLibrary, exportLibrary,
  importLibraryRecords, parseLibraryExport, readLibrary, readRecordKey, recordKey,
  removeLibraryItem, type LibraryRecords, type LibraryRemote,
} from '../../src/library';
import { getScope } from '../../src/library/records';
import { valueOf } from '../core/helpers/branchRoute';
import { makeRecords } from './syncScene';

interface Service {
  connect: () => Required<LibraryRemote>;
  damage: (records: LibraryRecords, keys: string[], missing: boolean) => Promise<void>;
  verify?: (records: LibraryRecords) => Promise<void>;
}

const deck = recordKey('deck', 'small');
const route = recordKey('route', 'route');
const environment = recordKey('environment', 'environment');
const modes = [
  'missing version', 'missing route', 'unreadable route', 'unreadable version',
  'missing deck', 'unreadable deck', 'missing all', 'missing route only',
] as const;

export async function seedMembership(remote: LibraryRemote, owner: string) {
  const { records: original, edit } = makeRecords();
  const library = readLibrary(original);
  const siblings = valueOf(addLibraryRoute(library, { ...library.routes[0], id: 'sibling' }));
  const records = valueOf(encodeLibrary(siblings));
  expect(Object.keys(records).filter(key => readRecordKey(key)?.kind === 'deckVersion')).toHaveLength(1);
  const blank = await createMemoryStore().read(owner, 'blank');
  const seed = advanceStoreSnapshot(blank, records, blank.selection, 'seed');
  expect(await remote.publish(owner, seed.pending[0])).toEqual({
    kind: 'acknowledged', changeId: 'seed',
  });
  const base = { ...seed, pending: [] };
  const renamed = { ...records, [route]: edit('route', 'stale')[route] };
  const stale = advanceStoreSnapshot(base, renamed, base.selection, 'stale');
  return { base, records, stale: stale.pending[0] };
}

export function checkDeletionMembership(makeService: (owner: string) => Service) {
  it.each(modes)('deletes trusted membership, rejects stale changes and restores (%s)', async mode => {
    const owner = crypto.randomUUID();
    const { connect, damage, verify } = makeService(owner);
    const { records, stale } = await seedMembership(connect(), owner);
    const backup = valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: 'now' }));
    const pin = Object.keys(records).find(key => readRecordKey(key)?.kind === 'deckVersion')!;
    const target = mode.includes('version') ? pin : mode.includes('deck') ? deck : route;
    const routeOnly = mode === 'missing route only';
    const removed = Object.keys(records).filter(key =>
      routeOnly ? getScope(key) === route : key !== environment);
    const keys = mode === 'missing all' || routeOnly ? removed : [target];
    const missing = mode.startsWith('missing');
    await damage(records, keys, missing);

    const store = createMemoryStore();
    const client = createLibraryClient({ store, remote: connect(), clientId: 'tab',
      createChangeId: () => 'delete' });
    await client.open(owner);
    await client.consent(true);
    const loaded = await client.loadWinner();
    if (loaded.kind !== 'loaded') throw Error(loaded.code);
    const base = loaded.snapshot;
    expect(new Set(base.missing)).toEqual(new Set(missing ? keys : []));
    expect(base.parents?.[route]).toEqual([deck, pin]);
    expect(base.parents?.[pin]).toEqual([deck]);
    const expected = { ...records };
    for (const key of removed) delete expected[key];
    const item = routeOnly ? { kind: 'route' as const, id: 'route' }
      : { kind: 'deck' as const, id: 'small' };
    let local;
    if (keys.includes(item.kind === 'deck' ? deck : route)) {
      local = await client.save(base, base.records, base.selection, item);
    } else {
      const deleted = valueOf(removeLibraryItem(readLibrary(base.records), item, true));
      const next = { ...valueOf(encodeLibrary(deleted)), [environment]: records[environment] };
      local = await client.save(base, next, base.selection);
    }
    const deletion = local.pending[0];
    expect(deletion.entries).toHaveLength(removed.length);
    for (const key of removed) {
      expect(deletion.entries).toContainEqual({ key, value: null, baseRevision: 'seed' });
    }
    await client.whenIdle();
    const current = await store.readShared(owner);
    expect(current.pending).toEqual([]);
    expect(current.records).toEqual(expected);
    expect(current.missing).toEqual([]);
    const fresh = await connect().read(owner);
    if (fresh.kind !== 'loaded') throw Error(fresh.code);
    expect(fresh.image.records).toEqual(expected);
    expect(fresh.image.missing).toEqual([]);
    expect(fresh.image.parents).toEqual(current.parents);
    if (routeOnly) {
      expect(fresh.image.parents?.[recordKey('route', 'sibling')]).toEqual([deck, pin]);
      expect(readLibrary(fresh.image.records).problems).toEqual([]);
    }
    for (const key of removed) {
      expect(fresh.image.revisions[key]).toBe('delete');
      expect(fresh.image.parents).not.toHaveProperty([key]);
      expect(Object.values(fresh.image.parents!).flat()).not.toContain(key);
    }
    await verify?.(expected);
    expect(await connect().publish(owner, stale)).toEqual({ kind: 'conflict' });
    const incoming = valueOf(parseLibraryExport(backup)).records;
    const restored = valueOf(importLibraryRecords(fresh.image.records, incoming));
    const restore = advanceStoreSnapshot(current, restored, current.selection, 'restore');
    expect((await connect().publish(owner, restore.pending[0])).kind).toBe('acknowledged');
    expect(await connect().publish(owner, deletion)).toEqual({
      kind: 'acknowledged', changeId: 'delete',
    });
    const after = await connect().read(owner);
    if (after.kind !== 'loaded') throw Error(after.code);
    expect(after.image.records).toEqual(restored);
    expect(after.image.missing).toEqual([]);
    expect(readLibrary(after.image.records).problems).toEqual([]);
    await verify?.(restored);
  });

  it('conflicts on an intervening child edit with unchanged deck revision', async () => {
    const owner = crypto.randomUUID();
    const { connect } = makeService(owner);
    const { base, records, stale } = await seedMembership(connect(), owner);
    const next = { [environment]: records[environment] };
    const deletion = advanceStoreSnapshot(base, next, base.selection, 'delete').pending[0];
    expect(stale.entries.map(row => row.key)).not.toContain(deck);
    expect((await connect().publish(owner, stale)).kind).toBe('acknowledged');
    expect(await connect().publish(owner, deletion)).toEqual({ kind: 'conflict' });
    const read = await connect().read(owner);
    if (read.kind !== 'loaded') throw Error(read.code);
    expect(read.image.revisions[deck]).toBe('seed');
    expect(read.image.revisions[route]).toBe('stale');
    expect(readLibrary(read.image.records).problems).toEqual([]);
  });
}
