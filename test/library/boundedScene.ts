import { isDeepStrictEqual } from 'node:util';
import { expect } from 'vitest';
import { createDeckDraft } from '../../src/deck';
import {
  advanceStoreSnapshot, createLibraryClient, createLibraryDeck, createMemoryStore, encodeLibrary,
  exportLibrary, MAX_EXPORT_BYTES, MAX_RECORD_BYTES, parseLibraryExport, readLibrary, recordKey,
  renameLibraryItem,
  type Library, type LibraryRecords, type LibraryRemote, type SaveStatus,
} from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';

const metadata = { exportedAt: 'now', appVersion: 'test' };
export const first = recordKey('deck', 'D');
const second = recordKey('deck', 'E');
export const third = recordKey('deck', 'F');

export function nearLimit() {
  const filler = 'a'.repeat(MAX_RECORD_BYTES - 4096);
  const library = ['D', 'E', 'F', 'G'].reduce<Library>((current, id) =>
    valueOf(createLibraryDeck(current, createDeckDraft(id), 'plain')), readLibrary({}));
  const decks = Array.from({ length: MAX_EXPORT_BYTES / MAX_RECORD_BYTES }, (_, index) => ({
    ...library.decks[0], draft: createDeckDraft(String(index)), name: filler,
  }));
  function name(id: string, text: string) {
    const changed = valueOf(renameLibraryItem(library, { kind: 'deck', id }, text));
    return valueOf(encodeLibrary(changed))[recordKey('deck', id)];
  }
  const base = valueOf(encodeLibrary({ ...library, decks: [...decks, ...library.decks] }));
  const long = 'b'.repeat(180 * 1024);
  const winner = { ...base, [first]: name('D', 'winner'), [second]: name('E', long) };
  const loss = { ...base, [first]: name('D', long) };
  expect(exportLibrary({ ...winner, [first]: loss[first] }, metadata).ok).toBe(false);
  return { base, winner, loss, name };
}

export function download(records: LibraryRecords) {
  const exported = valueOf(exportLibrary(records, metadata));
  expect(Buffer.byteLength(exported)).toBeLessThanOrEqual(MAX_EXPORT_BYTES);
  return valueOf(parseLibraryExport(exported)).records;
}

export const orders = ['before', 'after'].flatMap(edit =>
  ['same', 'other'].map(reader => ({ edit, reader })));

async function prepareNearLimit(remote: LibraryRemote, owner: string, base: LibraryRecords,
  published: LibraryRecords, offlineIds: readonly string[]) {
  const store = createMemoryStore();
  const submitted: string[] = [];
  const statuses: SaveStatus[] = [];
  let sequence = 0;
  let isOffline = true;
  const service: LibraryRemote = {
    read: user => remote.read!(user),
    isAcknowledged: (user, id) => remote.isAcknowledged!(user, id),
    async publish(user, change) {
      submitted.push(change.id);
      if (isOffline && offlineIds.includes(change.id)) {
        return { kind: 'failed', code: 'offline' };
      }
      return remote.publish(user, change);
    },
  };
  const writer = createLibraryClient({ store, remote: service, clientId: 'tab',
    onStatus: status => statuses.push(status),
    createChangeId: () => `tab-${++sequence}` });
  await writer.open(owner);
  const empty = await writer.consent(true);
  await writer.save(empty, base, empty.selection);
  await writer.whenIdle();
  const seed = await store.readShared(owner);
  expect(seed.pending).toHaveLength(0);
  const competing = advanceStoreSnapshot(seed, published, seed.selection, 'other').pending[0];
  expect((await remote.publish(owner, competing)).kind).toBe('acknowledged');

  async function loadWinner(reader: string) {
    isOffline = false;
    submitted.length = 0;
    const loader = reader === 'same' ? writer : createLibraryClient({
      store, remote: service, clientId: 'reader', createChangeId: () => 'reader',
    });
    await loader.open(owner);
    const result = await loader.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    return { loader, result };
  }
  return { store, writer, seed, statuses, submitted, loadWinner,
    reconnect() { isOffline = false; } };
}

export async function checkQuotaRefusal(remote: LibraryRemote, owner: string, earlier: boolean) {
  const { base, winner, loss } = nearLimit();
  // 各端末の変更は単独では収まるが、別々のデッキ名を長くした結果は上限を超える。
  const published = { ...base, [second]: winner[second] };
  const { writer, seed, statuses, submitted, reconnect, loadWinner } = await prepareNearLimit(
    remote, owner, base, published, earlier ? ['tab-2'] : []);
  await writer.save(seed, loss, seed.selection);
  await writer.whenIdle();
  if (earlier) {
    expect(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'offline' });
    reconnect();
    await writer.retry();
  }
  expect(submitted).toEqual(earlier ? ['tab-1', 'tab-2', 'tab-2'] : ['tab-1', 'tab-2']);
  expect(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'quota' });
  const expected = earlier
    ? { id: 'tab-2', outcome: 'uncertain', awaitingReceipt: true }
    : { id: 'tab-2', outcome: 'rejected', awaitingReceipt: false };
  expect((await writer.listPendingChanges())[0]).toMatchObject(expected);
  const { result } = await loadWinner('same');
  expect(result.copies[0]).toMatchObject(expected);
  expect(result.archivedChangeIds).toEqual(['tab-2']);
  expect(result.snapshot.pending).toEqual([]);
  expect(isDeepStrictEqual(result.snapshot.records, published)).toBe(true);
  writer.close();
  await writer.open(owner);
  for (let attempt = 0; attempt < 2; attempt++) {
    const checked = await writer.refreshReceipts();
    if (checked.kind !== 'loaded') throw new Error(checked.code);
    expect(checked.snapshot.unresolvedIds ?? []).toEqual(earlier ? ['tab-2'] : []);
    expect(checked.copies[0]).toMatchObject(expected);
  }
  const [copy] = await writer.listConflicts();
  expect(isDeepStrictEqual(download(copy.records), loss)).toBe(true);
  await writer.retry();
  expect(submitted).toEqual([]);
  expect(statuses.at(-1)).toEqual({ kind: 'saved' });
  expect(await remote.isAcknowledged!(owner, 'tab-2')).toBe(false);
}

export async function checkBoundedRecovery(remote: LibraryRemote, owner: string,
  { edit, reader }: typeof orders[number]) {
  const { base, winner, loss, name } = nearLimit();
  const { writer, seed, store, loadWinner, submitted } = await prepareNearLimit(
    remote, owner, base, winner, ['tab-2']);
  const earlier = await writer.save(seed, loss, seed.selection);
  await writer.whenIdle();
  const shortened = { ...loss, [first]: name('D', 'short') };
  await writer.save(earlier, shortened, seed.selection);
  await writer.whenIdle();
  const accepted = name('F', 'USERCHANGE');
  async function editIndependent() {
    const current = await writer.open(owner);
    await writer.save(current, { ...current.records, [third]: accepted }, current.selection);
    await writer.whenIdle();
    expect(await remote.isAcknowledged!(owner, 'tab-4')).toBe(true);
  }
  if (edit === 'before') await editIndependent();
  const { result, loader } = await loadWinner(reader);
  expect(result.archivedChangeIds).toEqual(['tab-2', 'tab-3']);
  expect(result.copies.map(copy => copy.id)).toEqual(['tab-2', 'tab-3']);
  await loader.retry();
  expect(submitted).toEqual([]);
  if (edit === 'after') await editIndependent();
  const copies = await writer.listConflicts();
  expect(copies.map(row => row.id)).toEqual(['tab-2', 'tab-3']);
  expect(isDeepStrictEqual(download(copies[0].records), loss)).toBe(true);
  expect(isDeepStrictEqual(download(copies[1].records), shortened)).toBe(true);
  await writer.removeConflict('tab-3');
  writer.close();
  const reopened = await writer.open(owner);
  const shared = await store.readShared(owner);
  const downloaded = await remote.read!(owner);
  if (downloaded.kind !== 'loaded') throw new Error(downloaded.code);
  for (const snapshot of [reopened, shared, downloaded.image]) {
    expect(snapshot.records[third] === accepted).toBe(true);
    expect(snapshot.revisions[third]).toEqual('tab-4');
  }
  expect(reopened.pending.map(row => row.id)).toEqual([]);
  expect(reopened.conflict).toBe(false);
  expect(reopened.revisions).toEqual(downloaded.image.revisions);
  expect(reopened.revisions[first]).toBe('other');
  expect(reopened.revisions[second]).toBe('other');
  expect(isDeepStrictEqual(download(reopened.records), { ...winner, [third]: accepted })).toBe(true);
  expect(isDeepStrictEqual(shared.records, { ...winner, [third]: accepted })).toBe(true);
  expect(isDeepStrictEqual(downloaded.image.records, shared.records)).toBe(true);
}

export const pendingOrders = [first, third].flatMap(start =>
  ['same', 'other'].map(reader => ({ start, reader })));

export async function checkPendingAtLimit(remote: LibraryRemote, owner: string,
  { start, reader }: typeof pendingOrders[number]) {
  const { base, winner, loss, name } = nearLimit();
  const conflict = recordKey('deck', 'G');
  const published = { ...base, [second]: winner[second], [conflict]: name('G', 'winner') };
  const reduced = name('F', 'F');
  expect(Buffer.byteLength(reduced)).toBe(Buffer.byteLength(base[third]) - 4);
  expect(exportLibrary({ ...published, [third]: reduced }, metadata).ok).toBe(true);
  expect(exportLibrary({ ...published, [first]: loss[first] }, metadata).ok).toBe(false);
  const { writer, seed, store, statuses, loadWinner, submitted } = await prepareNearLimit(
    remote, owner, base, published, ['tab-2', 'tab-3']);
  const together = { ...loss, [third]: reduced };
  const expected = [start === first ? loss : { ...base, [third]: reduced }, together,
    { ...together, [conflict]: name('G', 'loser') }];
  let current = seed;
  for (const records of expected) {
    current = await writer.save(current, records, seed.selection);
    await writer.whenIdle();
  }
  const before = await store.readShared(owner);
  expect(before.pending.map(change => change.error)).toEqual(['offline', 'offline', 'conflict']);
  expect(submitted).toEqual(['tab-1', 'tab-2', 'tab-3', 'tab-4']);
  expect((await writer.listConflicts()).map(row => row.id)).toEqual(['tab-4']);
  expect(statuses.at(-1)).toMatchObject({ kind: 'conflict', retry: 'offline' });
  const { result, loader } = await loadWinner(reader);
  expect(result.archivedChangeIds).toEqual(['tab-2', 'tab-3']);
  expect(result.copies.map(row => row.id)).toEqual(['tab-2', 'tab-3', 'tab-4']);
  const keys = [start, start === first ? third : first, conflict];
  expect(result.copies.map(row => row.items)).toEqual(keys.map(key => [{ key, operation: 'update' }]));
  const original = await remote.read!(owner);
  if (original.kind !== 'loaded') throw new Error(original.code);
  expect(isDeepStrictEqual(original.image.records, published)).toBe(true);
  for (const snapshot of [result.snapshot, await store.readShared(owner), await writer.open(owner)]) {
    expect(snapshot.pending.map(row => row.id)).toEqual([]);
    expect(snapshot.conflict).toBe(false);
    expect(snapshot.revisions).toEqual(original.image.revisions);
    expect(snapshot.missing).toEqual(original.image.missing);
    expect(isDeepStrictEqual(snapshot.records, published)).toBe(true);
  }
  await loader.retry();
  await writer.retry();
  expect(submitted).toEqual([]);
  expect(statuses.at(-1)).toEqual({ kind: 'saved' });
  const copies = await writer.listConflicts();
  expect(copies.map(row => row.id)).toEqual(['tab-2', 'tab-3', 'tab-4']);
  for (const [index, copy] of copies.entries()) {
    expect(isDeepStrictEqual(copy, result.copies[index])).toBe(true);
    expect(isDeepStrictEqual(download(copy.records), expected[index])).toBe(true);
    expect(await remote.isAcknowledged!(owner, copy.id)).toBe(false);
  }
}

