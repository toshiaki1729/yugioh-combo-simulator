import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  addLibraryRoute, advanceStoreSnapshot, createLibraryClient, createMemoryStore, encodeLibrary,
  readLibrary, recordKey, type Library, type LibraryRecords, type LibraryRemote, type LibraryStore,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';
import { checkExport, makeRecords } from './syncScene';

type Service = LibraryRemote & Required<Pick<LibraryRemote, 'read' | 'isAcknowledged'>>;

const deck = recordKey('deck', 'small');
const environment = recordKey('environment', 'environment');
const card = recordKey('card', 'held', '90001');

async function startGuardCase(connect: (owner: string) => Service) {
  const factory = new IDBFactory();
  const openStore = () => createIndexedDbStore('guard', factory);
  const store = openStore();
  return { store, openStore, ...await startGuardClient(connect, store) };
}

async function startGuardClient(connect: (owner: string) => Service, store: LibraryStore) {
  const owner = crypto.randomUUID();
  const service = connect(owner);
  const submitted: string[] = [];
  const deckBases: [string, string | null][] = [];
  const offline = new Set<string>();
  const remote: LibraryRemote = {
    read: service.read.bind(service),
    isAcknowledged: service.isAcknowledged.bind(service),
    async publish(user, change) {
      submitted.push(change.id);
      const parent = change.entries.find(row => row.key === deck);
      if (parent) deckBases.push([change.id, parent.baseRevision]);
      if (offline.has(change.id)) return { kind: 'failed', code: 'offline' };
      return service.publish(user, change);
    },
  };
  let number = 0;
  const client = createLibraryClient({ store, remote, clientId: 'tab',
    createChangeId: () => `tab-${++number}` });
  const { records, edit } = makeRecords();
  const seed = valueOf(encodeLibrary(readLibrary(records)));
  await client.open(owner);
  const empty = await client.consent(true);
  await client.save(empty, seed, empty.selection);
  await client.whenIdle();
  const base = await store.readShared(owner);
  return { owner, service, submitted, deckBases, offline, remote, client, edit, seed, base };
}

function addSibling(records: LibraryRecords, id: string) {
  const source = readLibrary(records);
  const added = valueOf(addLibraryRoute(source, { ...source.routes[0], id }));
  return { ...valueOf(encodeLibrary(added)), [environment]: records[environment] };
}

export function testSuspendedGuards(connect: (owner: string) => Service) {
  it('C52: an intervening sibling detaches both queued creations chained by a deck guard',
    async () => {
      const { owner, service, store, submitted, client, seed, base } = await startGuardCase(connect);
      const source = readLibrary(seed);
      function createRoute(previous: Library, id: string) {
        return valueOf(addLibraryRoute(previous, { ...source.routes[0], id }));
      }
      const first = createRoute(source, 'first');
      const firstRecords = valueOf(encodeLibrary(first));
      const secondRecords = valueOf(encodeLibrary(createRoute(first, 'second')));
      const firstSave = await store.commit(owner, 'tab', base, firstRecords, base.selection, 'X');
      const secondSave = await store.commit(owner, 'tab', firstSave, secondRecords,
        base.selection, 'Y');
      expect(secondSave.pending.map(change => change.guards)).toEqual([[deck], [deck]]);
      expect(secondSave.pending[1].entries.find(row => row.key === deck)?.baseRevision).toBe('X');
      const winner = valueOf(encodeLibrary(createRoute(source, 'winner')));
      const competing = advanceStoreSnapshot(base, winner, base.selection, 'Z').pending[0];
      expect((await service.publish(owner, competing)).kind).toBe('acknowledged');
      await client.open(owner);
      const result = await client.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      checkExport(result.snapshot, winner);
      expect(result.snapshot.pending.map(row => row.id)).toEqual([]);
      const copies = await client.listConflicts();
      expect(copies.map(row => row.id)).toEqual(['X', 'Y']);
      checkExport({ ...base, records: copies[0].records }, firstRecords);
      checkExport({ ...base, records: copies[1].records }, secondRecords);
      await client.retry();
      expect(submitted).toEqual(['tab-1']);
      client.close();
      await store.close();
    },
  );

  const healthy = [true, false].flatMap(archived =>
    ['before', 'after'].map(timing => ({ archived, timing })));
  it.each(healthy)(
    'C52: a healthy creation supplies the sibling base $timing retry only if queued or accepted (archived $archived)',
    async ({ archived, timing }) => {
      const { owner, service, store, submitted, deckBases, client, seed, base } =
        await startGuardCase(connect);
      const source = readLibrary(seed);
      const first = valueOf(addLibraryRoute(source, { ...source.routes[0], id: 'first' }));
      const pending = await store.commit(owner, 'tab', base, valueOf(encodeLibrary(first)),
        base.selection, 'first');
      expect(pending.pending[0].guards).toContain(deck);
      let current = await client.open(owner);
      const parent = archived ? 'tab-1' : 'first';
      if (archived) {
        const result = await client.loadWinner();
        if (result.kind !== 'loaded') throw new Error(result.code);
        expect(result.archivedChangeIds).toEqual(['first']);
        current = result.snapshot;
        expect(current.pending.map(row => row.id)).toEqual([]);
        checkExport(current, seed);
        checkExport({ ...base, records: (await client.listConflicts())[0].records },
          pending.records);
      }
      if (timing === 'after') {
        await client.retry();
        const accepted = await store.readShared(owner);
        expect(accepted.pending.map(row => row.id)).toEqual([]);
        const published = await service.read(owner);
        if (published.kind !== 'loaded') throw new Error(published.code);
        expect(published.image.revisions[deck]).toBe(parent);
        expect(accepted.revisions[deck]).toBe(parent);
      }
      await client.save(current, addSibling(current.records, 'second'), base.selection);
      await client.whenIdle();
      await client.retry();
      expect(submitted).toEqual(archived ? ['tab-1', 'tab-2'] : ['tab-1', 'first', 'tab-2']);
      expect(deckBases.at(-1)).toEqual(['tab-2', parent]);
      const downloaded = await service.read(owner);
      if (downloaded.kind !== 'loaded') throw new Error(downloaded.code);
      expect(downloaded.image.revisions[recordKey('route', 'first')])
        .toBe(archived ? undefined : 'first');
      expect(downloaded.image.revisions[recordKey('route', 'second')]).toBe('tab-2');
      expect((await client.listConflicts()).map(row => row.id)).toEqual(archived ? ['first'] : []);
      client.close();
      await store.close();
    },
  );

  const orderings = ['memory', 'IndexedDB'].flatMap(storage =>
    ['before Y retry', 'between Y and Z', 'after Z'].map(timing => ({ storage, timing })));
  it.each(orderings)(
    'C52: sibling bases after skipping damaged X with recovery $timing ($storage)',
    async ({ storage, timing }) => {
      const database = storage === 'IndexedDB'
        ? createIndexedDbStore('guard', new IDBFactory()) : undefined;
      const store = database ?? createMemoryStore();
      const { owner, service, submitted, deckBases, offline, client, seed, base, edit } =
        await startGuardClient(connect, store);
      const held = addSibling(seed, 'held');
      const broken = { ...held, [card]: ' {' };
      const sibling = addSibling(broken, 'Y');
      const copies = new Map<string, LibraryRecords>([['tab-2', held], ['tab-3', broken]]);
      offline.add('tab-2');
      offline.add('tab-4');
      for (const records of [held, broken, sibling]) {
        await client.save(await client.open(owner), records, base.selection);
        await client.whenIdle();
      }
      const queued = await store.readShared(owner);
      expect(queued.pending.map(change => change.id)).toEqual(['tab-2', 'tab-3', 'tab-4']);
      const pendingGuard = queued.pending[2].entries.find(entry => entry.key === deck);
      expect(pendingGuard?.baseRevision).toBe('tab-2');
      expect(deckBases.at(-1)).toEqual(['tab-4', 'tab-1']);
      const archiveY = timing === 'before Y retry';
      const zId = timing === 'after Z' ? 'tab-5' : 'tab-6';
      const lossId = timing === 'after Z' ? 'tab-6' : 'tab-5';
      if (archiveY) copies.set('tab-4', sibling);
      offline.clear();
      async function recover() {
        const winner = { ...seed, [environment]: edit('environment', 'winner')[environment] };
        const competing = advanceStoreSnapshot(base, winner, base.selection, 'device');
        expect((await service.publish(owner, competing.pending[0])).kind).toBe('acknowledged');
        const local = await client.open(owner);
        const losing = { ...local.records, [environment]: edit('environment', 'local')[environment] };
        copies.set(lossId, losing);
        await client.save(local, losing, base.selection);
        await client.whenIdle();
        expect((await store.readShared(owner)).conflict).toBe(true);
        const downloaded = await service.read(owner);
        if (downloaded.kind !== 'loaded') throw new Error(downloaded.code);
        const result = await client.loadWinner();
        if (result.kind !== 'loaded') throw new Error(result.code);
        // 環境の競合には既に控えがある。今回初めて控えになるのは送信待ちのルートだけ。
        expect([...result.archivedChangeIds].sort())
          .toEqual([...copies.keys()].filter(id => id !== lossId).sort());
        expect(result.copies.map(copy => copy.id).sort()).toEqual([...copies.keys()].sort());
        const items = new Map(result.copies.map(copy => [copy.id, copy.items]));
        const heldRoute = recordKey('route', 'held');
        expect(items.get('tab-2')).toEqual([{ key: heldRoute, operation: 'create' }]);
        expect(items.get('tab-3')).toEqual([{ key: heldRoute, operation: 'update' }]);
        expect(items.get(lossId)).toEqual([{ key: environment, operation: 'update' }]);
        if (archiveY) {
          expect(items.get('tab-4')).toEqual([{ key: recordKey('route', 'Y'), operation: 'create' }]);
        }
        const beforeRetry = [...submitted];
        await client.retry();
        expect(submitted).toEqual(beforeRetry);
        for (const snapshot of [result.snapshot, await client.open(owner),
          await store.read(owner, 'other')]) {
          checkExport(snapshot, downloaded.image.records);
          expect(snapshot.revisions).toEqual(downloaded.image.revisions);
          expect(snapshot.missing ?? []).toEqual(downloaded.image.missing);
          expect(snapshot.pending.map(change => change.id)).toEqual([]);
        }
        const archived = await client.listConflicts();
        expect(archived.map(copy => copy.id).sort()).toEqual([...copies.keys()].sort());
        for (const { id, records } of archived) checkExport({ ...base, records }, copies.get(id)!);
      }
      if (archiveY) await recover();
      else {
        await client.retry();
        expect(deckBases.at(-1)).toEqual(['tab-4', 'tab-1']);
        expect((await store.readShared(owner)).revisions[deck]).toBe('tab-4');
        if (timing === 'between Y and Z') await recover();
      }
      const current = await client.open(owner);
      const parent = archiveY ? 'tab-1' : 'tab-4';
      expect(current.revisions[deck]).toBe(parent);
      await client.save(current, addSibling(current.records, 'Z'), base.selection);
      await client.whenIdle();
      expect(deckBases.at(-1)).toEqual([zId, parent]);
      expect((await store.readShared(owner)).revisions[deck]).toBe(zId);
      if (timing === 'after Z') await recover();
      const latest = await service.read(owner);
      if (latest.kind !== 'loaded') throw new Error(latest.code);
      expect(latest.image.revisions[deck]).toBe(zId);
      expect(latest.image.revisions[recordKey('route', 'Y')]).toBe(archiveY ? undefined : 'tab-4');
      expect(latest.image.revisions[recordKey('route', 'Z')]).toBe(zId);
      expect(latest.image.records[recordKey('route', 'held')]).toBeUndefined();
      expect(readLibrary(latest.image.records).problems).toEqual([]);
      expect(submitted).toEqual(['tab-1', 'tab-2', 'tab-4', ...(archiveY ? [] : ['tab-4']),
        'tab-5', 'tab-6']);
      client.close();
      await database?.close();
    },
  );

  it.each(['before', 'after'] as const)(
    'C52: winner recovery keeps the deck rename accepted %s a suspended creation guard in IndexedDB',
    async timing => {
      const { owner, service, openStore, store, submitted, remote, client, edit, seed, base } =
        await startGuardCase(connect);
      const renamed = edit('deck', 'acknowledged')[deck];
      const acceptedId = timing === 'before' ? 'tab-2' : 'tab-4';
      if (timing === 'before') {
        await client.save(base, { ...seed, [deck]: renamed }, base.selection);
        await client.whenIdle();
      }
      let local = await client.consent(false);
      const source = readLibrary(local.records);
      const created = valueOf(addLibraryRoute(source, { ...source.routes[0], id: 'held' }));
      const held = valueOf(encodeLibrary(created));
      const damaged = { ...held, [card]: ' {' };
      local = await client.save(local, held, base.selection);
      expect(local.pending[0].guards).toContain(deck);
      local = await client.save(local, damaged, base.selection);
      if (timing === 'after') {
        local = await client.save(local, { ...local.records, [deck]: renamed }, base.selection);
        expect(local.pending.at(-1)?.guards).toBeUndefined();
      }
      await client.consent(true);
      await client.whenIdle();
      expect(submitted).toEqual(['tab-1', acceptedId]);
      const accepted = await store.readShared(owner);
      expect(accepted.records[deck]).toBe(renamed);
      const published = await service.read(owner);
      if (published.kind !== 'loaded') throw new Error(published.code);
      expect(published.image.records[deck]).toBe(renamed);
      expect(published.image.revisions[deck]).toBe(acceptedId);

      const winner = edit('environment', 'winner')[environment];
      const competing = advanceStoreSnapshot(base, { ...seed, [environment]: winner },
        base.selection, 'device').pending[0];
      expect((await service.publish(owner, competing)).kind).toBe('acknowledged');
      const losing = edit('environment', 'losing')[environment];
      const lost = { ...accepted.records, [environment]: losing };
      await client.save(accepted, lost, base.selection);
      await client.whenIdle();
      expect((await store.readShared(owner)).conflict).toBe(true);
      const result = await client.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      expect(result.snapshot.records[deck]).toBe(renamed);
      expect(result.snapshot.revisions[deck]).toBe(acceptedId);
      client.close();
      await store.close();

      const reopened = openStore();
      const fresh = createLibraryClient({ store: reopened, remote, clientId: 'tab',
        createChangeId: () => 'sibling' });
      const restored = await fresh.open(owner);
      expect(restored.records[environment]).toBe(winner);
      expect(restored.records[deck]).toBe(renamed);
      expect(restored.revisions[deck]).toBe(acceptedId);
      expect(restored.pending.map(row => row.id)).toEqual([]);
      expect(await fresh.listHeldChanges()).toEqual([]);
      const recoveries = await fresh.listConflicts();
      expect(recoveries.map(row => row.id)).toEqual(timing === 'before'
        ? ['tab-3', 'tab-4', 'tab-5'] : ['tab-2', 'tab-3', 'tab-5']);
      for (const [index, records] of [held, damaged, lost].entries()) {
        checkExport({ ...restored, records: recoveries[index].records }, records);
      }
      const sibling = valueOf(addLibraryRoute(readLibrary(restored.records),
        { ...source.routes[0], id: 'sibling' }));
      await fresh.save(restored, valueOf(encodeLibrary(sibling)), base.selection);
      await fresh.whenIdle();
      expect(submitted).toEqual(['tab-1', acceptedId, 'tab-5', 'sibling']);
      const downloaded = await service.read(owner);
      if (downloaded.kind !== 'loaded') throw new Error(downloaded.code);
      expect(downloaded.image.records[deck]).toBe(renamed);
      expect(downloaded.image.revisions[recordKey('route', 'sibling')]).toBe('sibling');
      expect(downloaded.image.records[recordKey('route', 'held')]).toBeUndefined();
      expect(readLibrary(downloaded.image.records).problems).toEqual([]);
      fresh.close();
      await reopened.close();
    },
  );

  const readers = ['guard', 'rename'].flatMap(kind =>
    ['same', 'other'].map(reader => ({ kind, reader })));
  it.each(readers)(
    'C52: a changed parent detaches the creation with a deck $kind ($reader tab reads)',
    async ({ kind, reader }) => {
      const { owner, service, store, submitted, client, edit, seed, base } =
        await startGuardCase(connect);
      const local = await client.consent(false);
      const source = readLibrary(local.records);
      const held = valueOf(addLibraryRoute(source, { ...source.routes[0], id: 'held' }));
      const parent = kind === 'guard' ? seed[deck] : edit('deck', 'local')[deck];
      const records = { ...valueOf(encodeLibrary(held)), [deck]: parent };
      const creation = await client.save(local, records, base.selection);
      expect(creation.pending[0].guards?.includes(deck) ?? false).toBe(kind === 'guard');
      const damaged = { ...records, [card]: ' {' };
      await client.save(creation, damaged, base.selection);
      await client.consent(true);
      await client.whenIdle();
      const winner = { ...seed, [deck]: edit('deck', 'winner')[deck] };
      const change = advanceStoreSnapshot(base, winner, base.selection, 'device').pending[0];
      expect((await service.publish(owner, change)).kind).toBe('acknowledged');
      const loader = reader === 'same' ? client : createLibraryClient({
        store, remote: service, clientId: 'other', createChangeId: () => 'other',
      });
      await loader.open(owner);
      const result = await loader.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      expect(result.snapshot.pending.map(row => row.id)).toEqual([]);
      expect(result.snapshot.revisions[deck]).toBe('device');
      const reopened = await client.open(owner);
      checkExport(reopened, winner);
      expect(reopened.revisions[deck]).toBe('device');
      checkExport(result.snapshot, winner);
      const copies = await client.listConflicts();
      expect(copies.map(row => row.id)).toEqual(['tab-2', 'tab-3']);
      checkExport({ ...base, records: copies[0].records }, records);
      checkExport({ ...base, records: copies[1].records }, damaged);
      await client.retry();
      expect(submitted).toEqual(['tab-1']);
      client.close();
      await store.close();
    },
  );
}
