import { isDeepStrictEqual } from 'node:util';
import { expect, it } from 'vitest';
import {
  advanceStoreSnapshot, createLibraryClient, createMemoryStore, readLibrary, recordKey,
  type LibraryRemote, type SaveStatus,
} from '../../src/library';
import { checkExport, makeRecords } from './syncScene';

type Connect = (owner: string, beforePublication: () => Promise<void>) => Required<LibraryRemote>;

const deck = recordKey('deck', 'small');
const environment = recordKey('environment', 'environment');

function gate() {
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  return { paused, release };
}

export function testMixedStatus(connect: Connect) {
  it('C50/C54: a stale tab cannot retry an archived in-flight edit or mistake it for a loss',
    async () => {
      const owner = crypto.randomUUID();
      const store = createMemoryStore();
      const { records, edit } = makeRecords();
      const submitted: string[] = [];
      const statuses: SaveStatus[] = [];
      const started = gate();
      const finish = gate();
      const service = connect(owner, async () => {
        if (submitted.length !== 2) return;
        started.release();
        await finish.paused;
      });
      const remote: LibraryRemote = {
        read: service.read.bind(service),
        isAcknowledged: service.isAcknowledged.bind(service),
        publish(user, change) {
          submitted.push(change.id);
          return service.publish(user, change);
        },
      };
      let serial = 0;
      const author = createLibraryClient({ store, remote, clientId: 'author',
        createChangeId: () => `author-${++serial}` });
      const stale = createLibraryClient({ store, remote, clientId: 'stale',
        createChangeId: () => 'stale', onStatus: value => statuses.push(value) });
      const other = createLibraryClient({ store, remote, clientId: 'other',
        createChangeId: () => 'other' });
      await author.open(owner);
      const empty = await author.consent(true);
      await author.save(empty, records, empty.selection);
      await author.whenIdle();
      const base = await store.readShared(owner);
      const local = edit('deck', 'in flight');
      await author.save(base, local, base.selection);
      await started.paused;
      try {
        checkExport(await stale.open(owner), local);
        await other.open(owner);
        const recovery = await other.loadWinner();
        if (recovery.kind !== 'loaded') throw new Error(recovery.code);
        expect(recovery.snapshot.pending).toEqual([]);
        checkExport(recovery.snapshot, records);
        expect((await stale.listConflicts()).map(copy => copy.id)).toEqual(['author-2']);
        statuses.length = 0;
        await stale.retry();
        expect(statuses).toEqual([{ kind: 'unsaved', code: 'acknowledgement', canRetry: false }]);
      } finally {
        finish.release();
      }
      await author.whenIdle();
      await stale.retry();
      expect(statuses.at(-1)).toEqual({ kind: 'saved' });
      expect(await stale.listConflicts()).toEqual([]);
      checkExport(await stale.open(owner), local);
      expect(submitted).toEqual(['author-1', 'author-2']);
    });

  it.each([false, true])(
    'C50: checks the displayed offline edit after another tab loads the winner (acknowledged $0)',
    async acknowledged => {
      const owner = crypto.randomUUID();
      const store = createMemoryStore();
      const { records, edit } = makeRecords();
      const submitted: string[] = [];
      const statuses: SaveStatus[] = [];
      let offline = false;
      const service = connect(owner, async () => {
        if (offline) throw new Error('offline');
      });
      const remote: LibraryRemote = {
        read: service.read.bind(service),
        isAcknowledged: service.isAcknowledged.bind(service),
        publish(user, change) {
          submitted.push(change.id);
          return service.publish(user, change);
        },
      };
      let serial = 0;
      const author = createLibraryClient({ store, remote, clientId: 'author',
        createChangeId: () => `author-${++serial}` });
      const other = createLibraryClient({ store, remote, clientId: 'other',
        createChangeId: () => 'other', onStatus: value => statuses.push(value) });
      await author.open(owner);
      const empty = await author.consent(true);
      await author.save(empty, records, empty.selection);
      await author.whenIdle();
      const base = await store.readShared(owner);
      offline = true;
      const local = edit('deck', 'offline edit');
      await author.save(base, local, base.selection);
      await author.whenIdle();
      const displayed = await other.open(owner);
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
      checkExport(displayed, local);
      offline = false;
      if (acknowledged) await author.retry();
      const before = acknowledged ? await store.readShared(owner) : base;
      const winner = edit('deck', 'winner');
      const device = advanceStoreSnapshot(before, winner, before.selection, 'device');
      expect((await service.publish(owner, device.pending[0])).kind).toBe('acknowledged');
      if (!acknowledged) await author.retry();
      const loaded = await author.loadWinner();
      if (loaded.kind !== 'loaded') throw new Error(loaded.code);
      checkExport(loaded.snapshot, winner);
      expect(submitted).toEqual(['author-1', 'author-2', 'author-2']);
      statuses.length = 0;
      await other.retry();
      expect(submitted).toEqual(['author-1', 'author-2', 'author-2']);
      checkExport(displayed, local);
      if (acknowledged) {
        expect(statuses).toEqual([{ kind: 'saved' }]);
      } else {
        expect(statuses).toEqual([{ kind: 'conflict', keys: [deck] }]);
        const recovered = await other.loadWinner();
        if (recovered.kind !== 'loaded') throw new Error(recovered.code);
        checkExport(recovered.snapshot, winner);
        expect(statuses.at(-1)).toEqual({ kind: 'saved' });
      }
    });

  for (const source of ['local', 'remote']) {
    it.each([
      { offline: false, removeDuringUpload: true },
      { offline: true, removeDuringUpload: true },
      { offline: true, removeDuringUpload: false },
    ])(
      `C50/C54: preserves the displayed ${source} loss during another upload and copy removal (offline $offline, remove during upload $removeDuringUpload)`,
      async ({ offline, removeDuringUpload }) => {
        const owner = crypto.randomUUID();
        const store = createMemoryStore();
        const submitted: string[] = [];
        const statuses: SaveStatus[] = [];
        const started = gate();
        const finish = gate();
        let intercept = false;
        const service = connect(owner, async () => {
          if (!intercept) return;
          intercept = false;
          started.release();
          await finish.paused;
          if (offline) throw new Error('offline');
        });
        const remote: LibraryRemote = {
          read: service.read.bind(service),
          isAcknowledged: service.isAcknowledged.bind(service),
          publish: async (user, change) => {
            submitted.push(change.id);
            return service.publish(user, change);
          },
        };
        const { records, edit } = makeRecords();
        const winner = edit('deck', 'winner');
        const loss = edit('deck', 'loser');
        let serial = 0;
        const client = createLibraryClient({ store, remote, clientId: 'tab',
          createChangeId: () => `tab-${++serial}`, onStatus: value => statuses.push(value) });
        await client.open(owner);
        const empty = await client.consent(true);
        await client.save(empty, records, empty.selection);
        await client.whenIdle();
        const base = await store.read(owner, 'tab');
        if (source === 'remote') {
          const winning = advanceStoreSnapshot(base, winner, base.selection, 'other');
          expect((await service.publish(owner, winning.pending[0])).kind).toBe('acknowledged');
        } else {
          const other = createLibraryClient({ store, remote, clientId: 'other', createChangeId: () => 'other' });
          await other.open(owner);
          await other.save(base, winner, base.selection);
          await other.whenIdle();
        }
        submitted.length = 0;
        statuses.length = 0;
        await client.save(base, loss, base.selection);
        await client.whenIdle();
        const conflict = { kind: 'conflict', keys: expect.arrayContaining([deck]) };
        expect(statuses.at(-1)).toMatchObject(conflict);
        const current = await client.open(owner);
        expect(readLibrary(current.records).decks[0].name).toBe('loser');
        const independent = { ...loss, [environment]: edit('environment', 'unrelated')[environment] };
        intercept = true;
        const visible = await client.save(current, independent, current.selection);
        await started.paused;
        expect(readLibrary(visible.records).decks[0].name).toBe('loser');
        const [copy] = await store.listConflicts(owner);
        expect(copy.id).toBe('tab-2');
        expect(isDeepStrictEqual(copy.records, loss)).toBe(true);
        if (removeDuringUpload) await store.removeConflict(owner, 'other', copy.id);
        finish.release();
        await client.whenIdle();
        const expected = source === 'remote' ? ['tab-2', 'tab-3'] : ['tab-3'];
        expect(submitted).toEqual(expected);
        expect(statuses).not.toContainEqual({ kind: 'saved' });
        expect(statuses.at(-1)).toMatchObject(offline ? { ...conflict, retry: 'offline' } : conflict);
        const server = await service.read(owner);
        if (server.kind !== 'loaded') throw new Error(server.code);
        expect(server.image.revisions[deck]).toBe('other');
        expect(server.image.revisions[environment]).toBe(offline ? 'tab-1' : 'tab-3');
        client.close();
        const restored = await client.open(owner);
        const shown = readLibrary(restored.records);
        expect(shown.environments[0].name).toBe('unrelated');
        const isLosing = shown.decks[0].name === 'loser';
        if (!removeDuringUpload) expect(shown.decks[0].name).toBe('loser');
        else if (source === 'local') expect(shown.decks[0].name).toBe('winner');
        if (isLosing) expect(statuses.at(-1)).toMatchObject(conflict);
        if (offline) {
          expect(statuses.at(-1)).toMatchObject(isLosing
            ? { ...conflict, retry: 'offline' } : { kind: 'unsaved', code: 'offline' });
          await client.retry();
          expect(submitted).toEqual([...expected, 'tab-3']);
          const uploaded = await service.read(owner);
          if (uploaded.kind !== 'loaded') throw new Error(uploaded.code);
          expect(uploaded.image.revisions[environment]).toBe('tab-3');
          expect(uploaded.image.revisions[deck]).toBe('other');
        }
        expect(statuses.at(-1)?.kind).toBe(isLosing ? 'conflict' : 'saved');
        if (isLosing) expect(statuses.at(-1)).not.toHaveProperty('retry');
        if (!removeDuringUpload) {
          const loaded = await client.loadWinner();
          if (loaded.kind !== 'loaded') throw new Error(loaded.code);
          const recovered = readLibrary(loaded.snapshot.records);
          expect(recovered.decks[0].name).toBe('winner');
          expect(recovered.environments[0].name).toBe('unrelated');
          expect(statuses.at(-1)).toEqual({ kind: 'saved' });
          expect((await client.listConflicts()).map(row => row.id)).toEqual([copy.id]);
          await client.removeConflict(copy.id);
          const after = await client.open(owner);
          expect(readLibrary(after.records).decks[0].name).toBe('winner');
          expect(submitted).toEqual([...expected, 'tab-3']);
        }
        expect(await client.listConflicts()).toEqual([]);
      });
  }
}
