import { expect, it, vi } from 'vitest';
import {
  createLibraryClient, createMemoryStore, recordKey, type LibraryRemote,
} from '../../src/library';
import { checkExport, makeRecords } from './syncScene';

const deck = recordKey('deck', 'small');
const route = recordKey('route', 'route');
const environment = recordKey('environment', 'environment');
type Connect = (owner: string) => { remote: Required<LibraryRemote> };

async function startRecovery(connect: Connect) {
  const owner = crypto.randomUUID();
  const { remote } = connect(owner);
  const store = createMemoryStore();
  const base = await store.consent(owner, 'local', true);
  const createTab = (clientId: string) => createLibraryClient({
    store, clientId, remote, createChangeId: () => crypto.randomUUID(),
  });
  const writer = createTab('local');
  const reader = createTab('other');
  return { store, owner, base, writer, reader, remote };
}

export function testRecoveryExports(connect: Connect) {
  it('refuses deletion over a rename, then archives both separately including the empty library',
    async () => {
      const { records, edit } = makeRecords();
      const { owner, remote, store, base: initial, reader, writer } = await startRecovery(connect);
      const seed = await store.commit(owner, 'local', initial, records, initial.selection, 'initial');
      expect((await remote.publish(owner, seed.pending[0])).kind).toBe('acknowledged');
      const base = await store.settle(owner, 'local', 'initial', 'saved');
      const publish = vi.spyOn(remote, 'publish');
      const renamed = edit('deck', 'rename');
      const first = await store.commit(owner, 'local', base, renamed, base.selection, 'rename');
      const refused = await store.commit(owner, 'local', first, {}, base.selection, 'refused');
      expect(refused.refusal?.code).toBe('deletion-pending');
      expect(refused.refusal?.path).toContain('rename');
      checkExport(refused, renamed);
      expect(await store.readShared(owner)).toEqual(first);
      expect(await store.listConflicts(owner)).toEqual([]);
      await reader.open(owner);
      const recovery = await reader.loadWinner();
      if (recovery.kind !== 'loaded') throw Error(recovery.code);
      expect(recovery.archivedChangeIds).toEqual(['rename']);
      expect(recovery.snapshot.pending).toEqual([]);
      checkExport(recovery.snapshot, records);
      checkExport({ ...recovery.snapshot, records: recovery.copies[0].records }, renamed);
      const downloaded = recovery.snapshot;
      const obsolete = await store.commit(owner, 'local', first, {}, first.selection, 'obsolete');
      expect(obsolete.refusal?.code).toBe('stale-library');
      expect(await store.readShared(owner)).toEqual(downloaded);
      expect(await store.listConflicts(owner)).toEqual(recovery.copies);
      const last = await store.commit(owner, 'local', downloaded, {}, downloaded.selection, 'delete');
      expect(last.records).toEqual({});
      expect(last.pending.map(row => row.id)).toEqual(['delete']);
      const result = await reader.loadWinner();
      if (result.kind !== 'loaded') throw Error(result.code);
      expect(result.archivedChangeIds).toEqual(['delete']);
      expect(result.copies.map(copy => copy.id)).toEqual(['rename', 'delete']);
      expect(result.copies[0].items).toEqual([{ key: deck, operation: 'update' }]);
      expect(result.copies[1].items).toContainEqual({ key: deck, operation: 'delete' });
      expect(result.copies[1].items).toContainEqual({ key: environment, operation: 'delete' });
      expect(result.copies[1].items).toContainEqual({ key: route, operation: 'delete' });
      checkExport(result.snapshot, records);
      expect(result.snapshot.pending).toEqual([]);
      await reader.retry();
      const again = await reader.loadWinner();
      if (again.kind !== 'loaded') throw Error(again.code);
      expect(again.archivedChangeIds).toEqual([]);
      expect(again.copies).toEqual(result.copies);
      const reopened = await writer.open(owner);
      checkExport(reopened, records);
      const copies = await writer.listConflicts();
      checkExport({ ...reopened, records: copies[0].records }, renamed);
      checkExport({ ...reopened, records: copies[1].records }, {});
      await writer.retry();
      expect(publish).not.toHaveBeenCalled();
    });

  it('distinguishes a restored deck from an update when a deletion revision exists', async () => {
    const { store, owner, base, remote, reader } = await startRecovery(connect);
    const records = { [deck]: makeRecords().records[deck] };
    let current = base;
    for (const [id, next] of [['seed', records], ['delete', {}]] as const) {
      const queued = await store.commit(owner, 'local', current, next, base.selection, id);
      expect((await remote.publish(owner, queued.pending[0])).kind).toBe('acknowledged');
      current = await store.settle(owner, 'local', id, 'saved');
    }
    const restored = await store.commit(owner, 'local', current, records, base.selection, 'restore');
    expect(restored.pending[0].entries[0].baseRevision).toBe('delete');
    await reader.open(owner);
    const result = await reader.loadWinner();
    if (result.kind !== 'loaded') throw Error(result.code);
    expect(result.copies[0].items).toEqual([{ key: deck, operation: 'create' }]);
    checkExport({ ...base, records: result.copies[0].records }, records);
    expect(result.snapshot.records).toEqual({});
    const read = vi.spyOn(remote, 'read');
    expect((await reader.refreshReceipts()).kind).toBe('loaded');
    expect(read).not.toHaveBeenCalled();
  });

  it('counts the distinct IDs of a split import and keeps the whole original in each export',
    async () => {
      const { store, owner, base, remote, reader, writer } = await startRecovery(connect);
      const publish = vi.spyOn(remote, 'publish');
      const imported = { ...makeRecords().records, [route]: ' {' };
      const queued = await store.commit(owner, 'local', base, imported, base.selection, 'import');
      expect(queued.pending.map(change => change.id)).toEqual(['import', 'import:1']);
      await reader.open(owner);
      const result = await reader.loadWinner();
      if (result.kind !== 'loaded') throw Error(result.code);
      expect(result.archivedChangeIds).toEqual(['import', 'import:1']);
      expect(result.copies.map(copy => copy.id)).toEqual(result.archivedChangeIds);
      expect(result.copies[0].items).toContainEqual({ key: deck, operation: 'create' });
      expect(result.copies[1].items).toContainEqual({ key: route, operation: 'create' });
      const reopened = await writer.open(owner);
      checkExport(reopened, {});
      expect(reopened.pending).toEqual([]);
      const copies = await writer.listConflicts();
      expect(copies).toEqual(result.copies);
      for (const copy of copies) checkExport({ ...reopened, records: copy.records }, imported);
      await writer.retry();
      expect(publish).not.toHaveBeenCalled();
    });

  it.each(['deck', 'environment'] as const)(
    'explicit recovery archives incompatible %s X, readable successor Y and unrelated Z',
    async kind => {
      const { store, owner, base, remote, reader, writer } = await startRecovery(connect);
      const publish = vi.spyOn(remote, 'publish');
      const { records, edit } = makeRecords();
      const [key, separate] = kind === 'deck' ? [deck, environment] : [environment, deck];
      const raw = JSON.stringify({ ...JSON.parse(records[key]), recordVersion: 'future' });
      const first = { [key]: raw };
      const second = { [key]: edit(kind, 'Y')[key] };
      const third = { ...second, [separate]: records[separate] };
      const initial = await store.commit(owner, 'local', base, first, base.selection, 'X');
      const updated = await store.commit(owner, 'local', initial, second, base.selection, 'Y');
      await store.commit(owner, 'local', updated, third, base.selection, 'Z');
      await reader.open(owner);
      const result = await reader.loadWinner();
      if (result.kind !== 'loaded') throw Error(result.code);
      expect(result.archivedChangeIds).toEqual(['X', 'Y', 'Z']);
      const reopened = await writer.open(owner);
      expect(reopened.pending).toEqual([]);
      checkExport(reopened, {});
      const copies = await writer.listConflicts();
      expect(copies.map(copy => copy.id)).toEqual(result.archivedChangeIds);
      [first, second, third].forEach((expected, index) =>
        checkExport({ ...reopened, records: copies[index].records }, expected));
      await writer.retry();
      expect(publish).not.toHaveBeenCalled();
    });
}
