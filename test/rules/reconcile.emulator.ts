import { collection, getDocs, updateDoc } from 'firebase/firestore/lite';
import { expect, it, vi } from 'vitest';
import {
  createLibraryClient, createMemoryStore, readLibrary, recordKey, renameLibraryRoute,
} from '../../src/library';
import { checkExport, makeRecords } from '../library/syncScene';
import { makeDevice } from './device';

it('archives a queued rename on recovery of a damaged card and never retries it after repair',
  async () => {
    const owner = crypto.randomUUID();
    const { database, remote } = makeDevice(owner);
    const store = createMemoryStore();
    const send = vi.spyOn(remote, 'publish');
    const client = createLibraryClient({ store, remote, clientId: 'editor',
      createChangeId: () => crypto.randomUUID() });
    const { records, edit } = makeRecords();
    const card = recordKey('card', 'route', '90001');
    const route = recordKey('route', 'route');
    await client.open(owner);
    const blank = await client.consent(true);
    await client.save(blank, records, blank.selection);
    await client.whenIdle();
    const base = await store.readShared(owner);
    const documents = await getDocs(collection(database, 'users', owner, 'records'));
    const document = documents.docs.find(row => row.get('payload') === records[card])!;
    await updateDoc(document.ref, { payload: ' {' });
    const pending = edit('route', 'pending rename');
    await client.save(base, pending, base.selection);
    await client.whenIdle();
    expect((await store.readShared(owner)).pending[0].error).toBe('damaged');
    expect((await client.loadWinner()).kind).toBe('loaded');
    const reopened = await client.open(owner);
    const saved = readLibrary(reopened.records);
    expect(reopened.records[card]).toBe(' {');
    expect(reopened.revisions[card]).toBe(base.revisions[card]);
    expect(saved.lockedRoutes?.has('route')).toBe(true);
    expect(renameLibraryRoute(saved.routes[0], 'another').ok).toBe(false);
    expect(reopened.pending).toEqual([]);
    const copies = await client.listConflicts();
    expect(copies).toHaveLength(1);
    expect(copies[0].items).toContainEqual({ key: route, operation: 'update' });
    checkExport({ ...reopened, records: copies[0].records }, pending);
    send.mockClear();
    await client.retry();
    await client.retry();
    expect(send).not.toHaveBeenCalled();
    await updateDoc(document.ref, { payload: records[card] });
    expect((await client.loadWinner()).kind).toBe('loaded');
    await client.retry();
    expect(send).not.toHaveBeenCalled();
    checkExport(await client.open(owner), records);
    expect((await makeDevice(owner).read()).records).toEqual(records);
    expect(await client.listConflicts()).toEqual(copies);
  });
