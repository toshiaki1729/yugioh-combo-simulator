import { isDeepStrictEqual } from 'node:util';
import { deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore/lite';
import { expect, it } from 'vitest';
import { advanceStoreSnapshot, readRecordKey, recordKey } from '../../src/library';
import { getScopeId, getSpace, type Space } from '../../src/storage/firebaseScopes';
import { checkDeletionMembership, seedMembership } from '../library/deletionMembership';
import { makeDevice } from './device';

async function captureGeneration(space: Space) {
  const generation = (await getDoc(space.head)).data();
  const collections = [space.heads, space.manifests, space.receipts, space.records];
  const documents = await Promise.all(collections.map(async collection => {
    const result = await getDocs(collection);
    return result.docs.map(row => [row.id, row.data()]);
  }));
  return { generation, documents };
}

async function getCardPage(space: Space, routeId: string) {
  const address = await getScopeId(recordKey('route', routeId));
  const head = await getDoc(doc(space.heads, address));
  const page = doc(space.manifests, head.get('id') + '-0');
  const original = (await getDoc(page)).get('payload');
  const rows = JSON.parse(original) as [string, string, string][];
  const card = rows.find(([key]) => readRecordKey(key)?.kind === 'card')!;
  expect(card).toBeDefined();
  return { page, original, rows, card };
}

it.each(['target points to sibling', 'sibling points to target', 'missing card row'])(
  'refuses an untrustworthy route deletion from a fresh device (%s)', async mode => {
    const owner = crypto.randomUUID();
    const { database, remote } = makeDevice(owner);
    const { base, records } = await seedMembership(remote, owner);
    const space = getSpace(database, owner);
    const target = await getCardPage(space, 'route');
    const sibling = await getCardPage(space, 'sibling');
    expect(target.card[2]).not.toBe(sibling.card[2]);
    const altered = mode === 'sibling points to target' ? sibling : target;
    if (mode === 'missing card row') altered.rows.splice(altered.rows.indexOf(altered.card), 1);
    else altered.card[2] = altered === target ? sibling.card[2] : target.card[2];
    await updateDoc(altered.page, { payload: JSON.stringify(altered.rows) });
    const before = await captureGeneration(space);

    const fresh = makeDevice(owner);
    const damaged = { kind: 'failed', code: 'damaged' };
    expect(await fresh.remote.read(owner)).toEqual(damaged);
    const item = { kind: 'route' as const, id: 'route' };
    const removal = advanceStoreSnapshot(base, records, base.selection, 'delete', item).pending[0];
    const entries = removal.entries.filter(entry =>
      mode !== 'missing card row' || entry.key !== target.card[0]);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every(entry => readRecordKey(entry.key)?.scope === 'route')).toBe(true);
    expect(await fresh.remote.publish(owner, { ...removal, entries }))
      .toEqual({ ...damaged, definitive: true });
    expect(await fresh.remote.isAcknowledged(owner, 'delete')).toBe(false);
    expect(isDeepStrictEqual(await captureGeneration(space), before)).toBe(true);
    await updateDoc(altered.page, { payload: altered.original });
    expect(isDeepStrictEqual((await fresh.read()).records, records)).toBe(true);
  },
);

checkDeletionMembership(owner => {
  const { database } = makeDevice(owner);
  const space = getSpace(database, owner);
  return {
    connect: () => makeDevice(owner).remote,
    async damage(records, keys, missing) {
      const pages = await getDocs(space.manifests);
      const entries = pages.docs.flatMap(page =>
        JSON.parse(page.get('payload')) as [string, string, string][]);
      for (const key of keys) {
        const [, , id] = entries.find(([entry]) => key === entry)!;
        const ref = doc(space.records, id);
        expect((await getDoc(ref)).get('payload')).toBe(records[key]);
        if (missing) await deleteDoc(ref);
        else await updateDoc(ref, { payload: ' {' });
      }
    },
    async verify(records) {
      expect((await getDocs(space.records)).size).toBe(Object.keys(records).length);
      expect((await getDoc(space.head)).get('bytes')).toBe(Buffer.byteLength(JSON.stringify(records)) - 1);
    },
  };
});

it.each(['wrong scope', 'empty revision', 'missing parents', 'missing page'])(
  'rejects an invalid deletion manifest without partial publication (%s)', async mode => {
    const owner = crypto.randomUUID();
    const { database, remote, read } = makeDevice(owner);
    const { base, records } = await seedMembership(remote, owner);
    const space = getSpace(database, owner);
    const route = recordKey('route', 'route');
    const head = doc(space.heads, await getScopeId(route));
    const before = (await getDoc(head)).data()!;
    const page = doc(space.manifests, before.id + '-0');
    const payload = (await getDoc(page)).get('payload');
    const entries = JSON.parse(payload);
    if (mode === 'wrong scope') entries[0][0] = recordKey('route', 'other');
    if (mode === 'empty revision') entries[0][1] = '';
    if (mode === 'missing parents') await updateDoc(head, { parents: [] });
    else if (mode === 'missing page') await updateDoc(head, { pages: before.pages + 1 });
    else await updateDoc(page, { payload: JSON.stringify(entries) });
    const deletion = advanceStoreSnapshot(base, {}, base.selection, 'delete').pending[0];
    const damaged = { kind: 'failed', code: 'damaged' };
    expect(await remote.read(owner)).toEqual(damaged);
    expect(await remote.publish(owner, deletion)).toEqual({ ...damaged, definitive: true });
    expect(await remote.isAcknowledged(owner, 'delete')).toBe(false);
    expect((await getDocs(space.records)).size).toBe(Object.keys(records).length);
    await updateDoc(head, before);
    await updateDoc(page, { payload });
    expect((await read()).records).toEqual(records);
  },
);

it.each(['missing generation', 'missing scope', 'incorrect bytes'])(
  'keeps the previous generation intact on a broken deletion index (%s)', async mode => {
    const owner = crypto.randomUUID();
    const { database, remote, read } = makeDevice(owner);
    const { base, records } = await seedMembership(remote, owner);
    const space = getSpace(database, owner);
    const scope = doc(space.heads, await getScopeId(recordKey('route', 'route')));
    const target = mode === 'missing scope' ? scope : space.head;
    const before = (await getDoc(target)).data()!;
    if (mode === 'incorrect bytes') await updateDoc(target, { bytes: 0 });
    else await deleteDoc(target);
    const deletion = advanceStoreSnapshot(base, {}, base.selection, 'delete').pending[0];
    expect(await remote.publish(owner, deletion))
      .toEqual({ kind: 'failed', code: 'damaged', definitive: true });
    expect(await remote.isAcknowledged(owner, 'delete')).toBe(false);
    await setDoc(target, before);
    expect((await read()).records).toEqual(records);
  },
);
