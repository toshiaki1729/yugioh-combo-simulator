import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import {
  createLibraryClient, recordKey, type ConflictCopy, type LibraryRemote, type PendingChange,
  type PublishResult, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { checkExport, makeRecords } from './syncScene';

type Connect = (owner: string) => Required<LibraryRemote>;
const environment = recordKey('environment', 'environment');
const route = recordKey('route', 'route');

function outcomes(copies: ConflictCopy[]) {
  return Object.fromEntries(copies.map(({ id, outcome, awaitingReceipt }) =>
    [id, { outcome, awaitingReceipt }]));
}

async function prepare(connect: Connect) {
  const owner = crypto.randomUUID();
  const service = connect(owner);
  const factory = new IDBFactory();
  const openStore = () => createIndexedDbStore(owner, factory);
  const store = openStore();
  const { records, edit } = makeRecords();
  const blank = await store.consent(owner, 'writer', true);
  const seed = await store.commit(owner, 'writer', blank, records, blank.selection, 'seed');
  expect((await service.publish(owner, seed.pending[0])).kind).toBe('acknowledged');
  const base = await store.settle(owner, 'writer', 'seed', 'saved');
  const submitted: string[] = [];
  let send!: (change: PendingChange) => void;
  let reply!: (value: PublishResult) => void;
  const request = new Promise<PendingChange>(resolve => { send = resolve; });
  const result = new Promise<PublishResult>(resolve => { reply = resolve; });
  const remote: LibraryRemote = {
    read: service.read.bind(service),
    isAcknowledged: service.isAcknowledged.bind(service),
    async publish(user, change) {
      expect(user).toBe(owner);
      submitted.push(change.id);
      send(change);
      return result;
    },
  };
  function client(clientId: string, database = store) {
    return createLibraryClient({ store: database, clientId, remote, createChangeId: () => 'X' });
  }
  const writer = client('writer');
  const local = edit('route', 'X');
  await writer.save(await writer.open(owner), local, base.selection);
  const change = await request;
  return { owner, service, openStore, store, edit, base, submitted, reply, change, client,
    writer, local };
}

export function testReceiptClassification(connect: Connect) {
  it('R5 #6: an archived receipt resolves the stale writer status across tabs', async () => {
    const { owner, service, store, change, client, reply, writer, submitted } = await prepare(connect);
    const statuses: SaveStatus[] = [];
    const viewer = createLibraryClient({ store, clientId: 'viewer', remote: service,
      onStatus: status => statuses.push(status), createChangeId: () => 'never' });
    await viewer.open(owner);
    const unsubscribe = viewer.subscribe(() => {});
    reply({ kind: 'failed', code: 'offline' });
    await writer.whenIdle();
    const reader = client('reader');
    await reader.open(owner);
    expect((await reader.loadWinner()).kind).toBe('loaded');
    await viewer.retry();
    expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'acknowledgement', canRetry: false });
    expect((await service.publish(owner, change)).kind).toBe('acknowledged');
    expect((await reader.refreshReceipts()).kind).toBe('loaded');
    await store.readShared(owner);
    expect(statuses.at(-1)).toEqual({ kind: 'saved' });
    expect((await viewer.readCopies()).unresolvedIds).toEqual([]);
    expect(submitted).toEqual(['X']);
    unsubscribe();
    await store.close();
  });

  it.each([false, true])(
    'R5 #6: late receipt after unavailable deletion (local storage failure %s)',
    async failure => {
      const { owner, service, store, change, reply, writer, edit, local, base } = await prepare(connect);
      const memoryOnly = new Map<string | null, StoreSnapshot>();
      const reader = createLibraryClient({ store, memoryOnly, clientId: 'reader', remote: service,
        createChangeId: () => 'deletion' });
      const stale = await reader.open(owner);
      const result = await reader.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      expect((await reader.readCopies()).copies).toMatchObject([{ id: 'X', records: local }]);
      const updates: StoreSnapshot[] = [];
      let previous: StoreSnapshot | undefined;
      const stop = reader.subscribe((image, status, before) => {
        expect(status.kind).toBe('saved');
        updates.push(image);
        previous = before;
      });
      if (failure) store.commit = async () => { throw new Error('local failure'); };
      const deletion = reader.save(failure ? result.snapshot : stale, edit('deletion', 'other'),
        result.snapshot.selection, { kind: 'route', id: 'route' });
      let refused: StoreSnapshot | undefined;
      if (failure) {
        await expect(deletion).rejects.toBeInstanceOf(LocalStorageFailure);
        checkFrozen(memoryOnly, owner, base.records, local);
      } else {
        refused = await deletion;
        expect(refused.refusal?.code).toBe('stale-library');
      }
      reply(await service.publish(owner, change));
      await writer.whenIdle();
      checkExport(await store.readShared(owner), local);
      expect(reader.failed()).toBe(failure);
      if (failure) {
        expect(updates).toHaveLength(0);
        await restoreFrozen(memoryOnly, owner, base.records, local);
        await expect(reader.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
      } else {
        expect(previous).toBe(refused);
        expect(updates).toHaveLength(1);
        checkExport(updates[0], local);
      }
      stop();
      await store.close();
    });

  it.each([false, true])(
    'R5 #4: a preflight refusal only settles its own attempt (other definitive %s)',
    async definitive => {
      const { owner, store, service, writer, reply, submitted } = await prepare(connect);
      const other = createLibraryClient({ store, clientId: 'other', createChangeId: () => 'unused',
        remote: {
          read: service.read.bind(service), isAcknowledged: service.isAcknowledged.bind(service),
          async publish(_, change) {
            submitted.push(change.id);
            if (definitive) return { kind: 'failed', code: 'quota', definitive: true };
            return { kind: 'failed', code: 'offline' };
          },
        } });
      await other.open(owner);
      await other.retry();
      expect(submitted).toEqual(['X', 'X']);
      const result = await other.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      expect(result.copies[0].outcome).toBe('uncertain');
      reply({ kind: 'failed', code: 'quota', definitive: true });
      await writer.whenIdle();
      expect((await other.readCopies()).unresolvedIds).toEqual(definitive ? [] : ['X']);
      expect((await other.listConflicts())[0].outcome).toBe(definitive ? 'rejected' : 'uncertain');
      await store.close();
    });

  it('review 4 #8: ambiguous X and unsubmitted U stay distinct through archive and restart',
    async () => {
      const { owner, service, store, openStore, base, submitted, change, client, writer, local,
        edit, reply } = await prepare(connect);
      reply({ kind: 'failed', code: 'offline' });
      await writer.whenIdle();
      const queue = await store.readShared(owner);
      expect(queue.pending.map(row => row.error)).toEqual(['offline']);
      const next = { ...local, [environment]: edit('environment', 'U')[environment] };
      await store.commit(owner, 'writer', queue, next, base.selection, 'U');
      const expected = {
        X: { outcome: 'uncertain', awaitingReceipt: true },
        U: { outcome: 'unsubmitted', awaitingReceipt: false },
      };
      expect(outcomes(await store.listPendingChanges!(owner))).toEqual(expected);
      const result = await writer.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      expect(result.archivedChangeIds.sort()).toEqual(['U', 'X']);
      expect(result.snapshot.pending).toEqual([]);
      expect(result.snapshot.unresolvedIds).toEqual(['X']);
      expect(outcomes(result.copies)).toEqual(expected);
      checkExport(result.snapshot, base.records);
      writer.close();
      await store.close();

      const reopened = openStore();
      const reader = client('reader', reopened);
      await reader.open(owner);
      expect(outcomes(await reader.listConflicts())).toEqual(expected);
      for (let attempt = 0; attempt < 2; attempt++) {
        const refreshed = await reader.refreshReceipts();
        if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
        expect(outcomes(refreshed.copies)).toEqual(expected);
        expect(refreshed.snapshot.unresolvedIds).toEqual(['X']);
        for (const copy of refreshed.copies) {
          checkExport({ ...base, records: copy.records }, copy.id === 'X' ? local : next);
        }
      }
      expect((await service.publish(owner, change)).kind).toBe('acknowledged');
      for (let attempt = 0; attempt < 2; attempt++) {
        const refreshed = await reader.refreshReceipts();
        if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
        expect(refreshed.snapshot.unresolvedIds ?? []).toEqual([]);
        expect(outcomes(refreshed.copies)).toEqual({ U: expected.U });
        checkExport({ ...base, records: refreshed.copies[0].records }, next);
        checkExport(refreshed.snapshot, local);
      }
      await reader.retry();
      expect(submitted).toEqual(['X']);
      expect(await service.isAcknowledged(owner, 'U')).toBe(false);
      await reopened.close();
    });

  it.each(['callback', 'restart'])(
    'review 4 #8: discarding the in-flight copy keeps its receipt after %s', async delivery => {
      const { owner, service, store, openStore, base, submitted, change, client, writer, local,
        reply } = await prepare(connect);
      const reader = client('reader');
      await reader.open(owner);
      const archived = await reader.loadWinner();
      if (archived.kind !== 'loaded') throw new Error(archived.code);
      expect(outcomes(archived.copies)).toEqual({
        X: { outcome: 'uncertain', awaitingReceipt: true },
      });
      const discarded = await reader.removeConflict('X');
      expect(await reader.listConflicts()).toEqual([]);
      expect(discarded.unresolvedIds).toEqual(['X']);
      checkExport(discarded, base.records);
      const idle = writer.whenIdle();
      if (delivery === 'restart') writer.close();
      const result = await service.publish(owner, change);
      expect(result.kind).toBe('acknowledged');
      reply(result);
      await idle;
      const current = await store.readShared(owner);
      if (delivery === 'callback') {
        expect(current.unresolvedIds ?? []).toEqual([]);
        checkExport(current, local);
      } else {
        expect(current.unresolvedIds).toEqual([]);
        expect(current.imagePendingIds).toEqual(['X']);
        expect(current.settled?.X).toBe('acknowledged');
      }
      writer.close();
      reader.close();
      await store.close();
      const reopened = openStore();
      const fresh = client('reader', reopened);
      await fresh.open(owner);
      for (let attempt = 0; attempt < 2; attempt++) {
        const refreshed = await fresh.refreshReceipts();
        if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
        expect(refreshed.snapshot.revisions[route]).toBe('X');
        expect(refreshed.snapshot.unresolvedIds ?? []).toEqual([]);
        expect(refreshed.snapshot.pending).toEqual([]);
        expect(refreshed.copies).toEqual([]);
        checkExport(refreshed.snapshot, local);
      }
      await fresh.retry();
      expect(submitted).toEqual(['X']);
      await reopened.close();
    });
}
