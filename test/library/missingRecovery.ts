import { expect } from 'vitest';
import {
  createLibraryClient, createMemoryStore, deleteLibraryRoute, encodeLibrary, exportLibrary,
  importLibraryRecords, parseLibraryExport, previewLibraryImport, readLibrary, recordKey,
  type LibraryRecords, type LibraryRemote,
} from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { checkExport, makeRecords } from './syncScene';

export const missingCard = recordKey('card', 'route', '90001');

export async function checkMissingRecovery(owner: string, connect: () => LibraryRemote,
  pendingRename: boolean, removeCard: (raw: string) => Promise<void>,
  checkSize?: (records: LibraryRecords) => Promise<void>) {
  const { records, edit } = makeRecords();
  const pending = edit('route', 'offline');
  const backup = valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: 'now' }));
  async function start(id: string) {
    const store = createMemoryStore();
    const client = createLibraryClient({ store, remote: connect(),
      clientId: id, createChangeId: () => id });
    await client.open(owner);
    await client.consent(true);
    let loaded = await client.loadWinner();
    if (loaded.kind !== 'loaded') throw Error(loaded.code);
    if (id === 'delete' && pendingRename) {
      const before = loaded.snapshot;
      const offline = await store.commit(owner, id, before, pending, before.selection, 'offline');
      const denied = await store.commit(owner, id, offline, edit('deletion', 'second'),
        before.selection, 'denied');
      expect(denied.refusal?.code).toBe('deletion-pending');
      expect(await store.readShared(owner)).toEqual(offline);
      expect(await client.listConflicts()).toEqual([]);
      await removeCard(records[missingCard]);
      loaded = await client.loadWinner();
      if (loaded.kind !== 'loaded') throw Error(loaded.code);
      expect(loaded.snapshot.pending).toEqual([]);
      expect(await client.listConflicts()).toMatchObject([{ id: 'offline', records: pending }]);
    }
    const base = loaded.snapshot;
    async function save(next: LibraryRecords) {
      const local = await client.save(base, next, base.selection);
      await client.whenIdle();
      const reopened = await client.open(owner);
      expect(reopened.pending).toEqual([]);
      expect(reopened.missing).toEqual([]);
      expect(reopened.records).toEqual(next);
      if (id === 'delete' && pendingRename) {
        const [copy] = await client.listConflicts();
        expect(copy.id).toBe('offline');
        expect(copy.records).toEqual(pending);
      }
      return local.pending.at(-1)!;
    }
    return { base, save };
  }

  await (await start('seed')).save(records);
  if (!pendingRename) await removeCard(records[missingCard]);
  const editor = await start('delete');
  expect(editor.base.missing).toEqual([missingCard]);
  const damaged = readLibrary(editor.base.records);
  expect(damaged.lockedRoutes?.has('route')).toBe(true);
  const removed = valueOf(encodeLibrary(deleteLibraryRoute(damaged, 'route')));
  const deletion = await editor.save(removed);
  expect(deletion.entries).toContainEqual({ key: missingCard, value: null, baseRevision: 'seed' });
  expect(deletion.guards ?? []).not.toContain(missingCard);
  const fresh = await start('restore');
  expect(fresh.base.missing).toEqual([]);
  expect(fresh.base.revisions[missingCard]).toBe('delete');
  expect(fresh.base.records).toEqual(removed);
  await checkSize?.(removed);

  const incoming = valueOf(parseLibraryExport(backup)).records;
  const preview = previewLibraryImport(fresh.base.records, incoming);
  expect(preview.find(row => row.kind === 'route')?.status).toBe('new');
  const restored = valueOf(importLibraryRecords(fresh.base.records, incoming));
  await fresh.save(restored);
  const { base } = await start('reader');
  expect(base.records).toEqual(restored);
  expect(base.missing).toEqual([]);
  expect(base.revisions[missingCard]).toBe('restore');
  expect(readLibrary(base.records).problems).toEqual([]);
  await checkSize?.(restored);
}

const outcomes = ['retry', 'recover', 'lost deletion', 'check receipts', 'recover after receipt',
  'accepted edit'] as const;
export const deletionCases = [false, true].flatMap(mixed =>
  outcomes.flatMap(outcome => {
    const choices = mixed && (outcome === 'retry' || outcome === 'check receipts');
    return (choices ? [false, true] : [false]).map(laterEdit => ({ mixed, outcome, laterEdit }));
  }));

export async function checkQueuedDeletion(owner: string, connect: () => LibraryRemote,
  removeCard: (raw: string) => Promise<void>,
  { mixed, outcome, laterEdit }: typeof deletionCases[number]) {
  const store = createMemoryStore();
  const remote = connect();
  const submitted: string[] = [];
  const delayed = outcome === 'lost deletion' || outcome === 'check receipts'
    || outcome === 'recover after receipt';
  let loseReply = delayed;
  function start() {
    return createLibraryClient({ store, clientId: 'writer', createChangeId: () => 'confirmed',
      remote: {
        read: remote.read!.bind(remote),
        isAcknowledged: remote.isAcknowledged!.bind(remote),
        async publish(uid, change) {
          submitted.push(change.id);
          const result = await remote.publish(uid, change);
          if (change.id === 'delete' && loseReply && result.kind === 'acknowledged') {
            loseReply = false;
            return { kind: 'failed', code: 'offline' };
          }
          return result;
        },
      } });
  }
  let client = start();
  const { records, edit } = makeRecords();
  const env = recordKey('environment', 'environment');
  const pending = { ...edit('route', 'offline') };
  if (mixed) pending[env] = edit('environment', 'mixed')[env];
  const removed = edit('deletion', 'second');
  const afterDeletion = { ...removed, [env]: pending[env] };
  const next = { ...removed, [env]: edit('environment', 'later')[env] };
  await client.open(owner);
  const empty = await client.consent(true);
  await store.commit(owner, 'writer', empty, records, empty.selection, 'seed');
  await client.retry();
  const base = await client.open(owner);
  const first = await store.commit(owner, 'writer', base, pending, base.selection, 'edit');
  expect(first.pending[0].entries).toHaveLength(mixed ? 2 : 1);
  const confirmation = { kind: 'route', id: 'route' } as const;
  const denied = await store.commit(owner, 'writer', first, afterDeletion, first.selection, 'denied',
    confirmation);
  expect(denied.refusal?.code).toBe('deletion-pending');
  expect(denied.refusal?.path).toContain('edit');
  checkExport(denied, pending);
  expect(await store.readShared(owner)).toEqual(first);
  expect(await client.listConflicts()).toEqual([]);
  expect(submitted).toEqual(['seed']);
  await client.open(owner);
  if (outcome === 'accepted edit') {
    await client.retry();
    expect(submitted).toEqual(['seed', 'edit']);
    expect((await store.readShared(owner)).records).toEqual(pending);
  } else {
    const recovery = await client.loadWinner();
    if (recovery.kind !== 'loaded') throw Error(recovery.code);
    expect(recovery.archivedChangeIds).toEqual(['edit']);
    checkExport(recovery.snapshot, records);
    checkExport({ ...recovery.snapshot, records: recovery.copies[0].records }, pending);
    expect(submitted).toEqual(['seed']);
  }
  const current = await client.open(owner);
  expect(current.pending).toEqual([]);
  const deleted = outcome === 'accepted edit' ? afterDeletion : removed;
  const queued = await store.commit(owner, 'writer', current, deleted, current.selection, 'delete',
    confirmation);
  expect(queued.pending.map(row => row.id)).toEqual(['delete']);
  if (laterEdit) await store.commit(owner, 'writer', queued, next, queued.selection, 'later');
  await removeCard(records[missingCard]);
  await client.open(owner);
  if (outcome === 'recover') {
    const loaded = await client.loadWinner();
    if (loaded.kind !== 'loaded') throw Error(loaded.code);
    expect(loaded.archivedChangeIds).toEqual(['delete']);
    const downloaded = { ...records };
    delete downloaded[missingCard];
    expect(loaded.snapshot.records).toEqual(downloaded);
    expect(loaded.snapshot.missing).toEqual([missingCard]);
    expect(loaded.snapshot.pending).toEqual([]);
    await client.retry();
    expect(submitted).toEqual(['seed']);
    await client.save(loaded.snapshot, removed, loaded.snapshot.selection, confirmation);
    await client.whenIdle();
    expect(submitted).toEqual(['seed', 'confirmed']);
  } else {
    await client.retry();
    if (delayed) {
      expect((await store.readShared(owner)).pending.map(row => row.id)).toEqual(['delete']);
      client.close();
      client = start();
      await client.open(owner);
      if (outcome === 'check receipts') {
        expect((await client.refreshReceipts()).kind).toBe('loaded');
        await client.retry();
        expect(submitted).toEqual(laterEdit ? ['seed', 'delete', 'later'] : ['seed', 'delete']);
      } else if (outcome === 'recover after receipt') {
        const recovery = await client.loadWinner();
        if (recovery.kind !== 'loaded') throw Error(recovery.code);
        expect(recovery.archivedChangeIds).toEqual([]);
        await client.retry();
        expect(submitted).toEqual(['seed', 'delete']);
      } else {
        await client.retry();
        expect(submitted).toEqual(['seed', 'delete', 'delete']);
      }
    } else if (outcome === 'accepted edit') {
      expect(submitted).toEqual(['seed', 'edit', 'delete']);
    } else {
      expect(submitted).toEqual(laterEdit ? ['seed', 'delete', 'later'] : ['seed', 'delete']);
    }
  }
  const reopened = await client.open(owner);
  const expected = laterEdit ? next : deleted;
  expect(reopened.records).toEqual(expected);
  expect(reopened.pending).toEqual([]);
  expect(reopened.missing ?? []).toEqual([]);
  const copies = await client.listConflicts();
  const archived = outcome === 'accepted edit' ? [] : [{ id: 'edit', records: pending }];
  if (outcome === 'recover') archived.push({ id: 'delete', records: removed });
  expect(copies.map(({ id, records }) => ({ id, records }))).toEqual(archived);
  for (const copy of copies) {
    const text = valueOf(exportLibrary(copy.records, { appVersion: 'test', exportedAt: 'now' }));
    expect(valueOf(parseLibraryExport(text)).records).toEqual(copy.records);
  }
  const result = await connect().read!(owner);
  if (result.kind !== 'loaded') throw Error(result.code);
  expect(result.image.records).toEqual(expected);
  expect(result.image.missing).toEqual([]);
  expect(result.image.revisions[missingCard]).toBe(outcome === 'recover' ? 'confirmed' : 'delete');
  if (laterEdit) expect(result.image.revisions[env]).toBe('later');
  expect(result.image.revisions).toEqual(reopened.revisions);
}
