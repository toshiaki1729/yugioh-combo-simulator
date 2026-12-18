import { isDeepStrictEqual } from 'node:util';
import { expect, it } from 'vitest';
import {
  advanceStoreSnapshot, createLibraryClient, createMemoryStore, recordKey,
  type LibraryRemote, type LibraryStore, type PublishResult, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { testReceiptClassification } from './receiptClassification';
import { testLateReceipts } from './receiptOrderLate';
import { checkExport, makeRecords } from './syncScene';

const route = recordKey('route', 'route');
const operations = [
  { first: 'deletion', second: null },
  { first: 'route', second: 'route' },
  { first: 'route', second: 'deletion' },
  { first: 'route', second: null },
] as const;
const times = ['before receipt', 'before read', 'after read'] as const;
const orders = [
  ...operations.flatMap(pair => times.map(time => ({ ...pair, time, accepted: true }))),
  ...(['route', 'deletion'] as const).flatMap(first =>
    (['route', 'deletion'] as const).map(second =>
      ({ first, second, time: 'before read', accepted: false }))),
];

// 通信は開始済みにし、サーバーが処理する順序と元のタブでの受領処理は別々に制御する。
async function dispatch(store: LibraryStore, service: LibraryRemote, owner: string,
  snapshot: StoreSnapshot) {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const change = snapshot.pending[0];
  let result!: Promise<PublishResult>;
  const started = await store.startPublication!(owner, snapshot, () => {
    result = wait.then(() => service.publish(owner, change));
  }, change.id);
  expect(started).toBe(true);
  return () => {
    release();
    return result;
  };
}

export function testReceiptOrder(connect: (owner: string) => Required<LibraryRemote>) {
  testLateReceipts(connect);
  testReceiptClassification(connect);

  it('receipt refresh accepts pending X behind Y without archiving or sending unrelated Z', async () => {
    const owner = crypto.randomUUID();
    const service = connect(owner);
    const store = createMemoryStore();
    const blank = await store.consent(owner, 'writer', true);
    const { records, edit } = makeRecords();
    const seed = await store.commit(owner, 'writer', blank, records, blank.selection, 'seed');
    expect((await service.publish(owner, seed.pending[0])).kind).toBe('acknowledged');
    const base = await store.settle(owner, 'writer', 'seed', 'saved');
    const x = await store.commit(owner, 'writer', base, edit('route', 'X'), base.selection, 'X');
    const accept = await dispatch(store, service, owner, x);
    expect((await accept()).kind).toBe('acknowledged');
    const y = advanceStoreSnapshot(x, edit('route', 'Y'), base.selection, 'Y');
    expect((await service.publish(owner, y.pending.at(-1)!)).kind).toBe('acknowledged');
    const environment = recordKey('environment', 'environment');
    const value = edit('environment', 'Z')[environment];
    const current = await store.readShared(owner);
    const local = await store.commit(owner, 'writer', current, { ...x.records, [environment]: value },
      base.selection, 'Z');
    const reader = createLibraryClient({ store, remote: service, clientId: 'reader',
      createChangeId: () => crypto.randomUUID() });
    await reader.open(owner);
    const refreshed = await reader.refreshReceipts();
    if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
    expect(refreshed.archivedChangeIds).toEqual([]);
    expect(refreshed.copies).toEqual([]);
    expect(refreshed.snapshot.pending).toEqual([local.pending.at(-1)]);
    expect(refreshed.snapshot.revisions).toEqual({ ...y.revisions, [environment]: 'Z' });
    checkExport(refreshed.snapshot, { ...y.records, [environment]: value });
    expect(await service.isAcknowledged(owner, 'Z')).toBe(false);
  });

  it('recognizes the last accepted write after disabling publication', async () => {
    const owner = crypto.randomUUID();
    const remote = connect(owner);
    const store = createMemoryStore();
    const blank = await store.consent(owner, 'writer', true);
    const { records } = makeRecords();
    const pending = await store.commit(owner, 'writer', blank, records, blank.selection, 'X');
    const accept = await dispatch(store, remote, owner, pending);
    expect((await accept()).kind).toBe('acknowledged');
    const reader = createLibraryClient({ store, remote, clientId: 'reader',
      createChangeId: () => crypto.randomUUID() });
    await reader.open(owner);
    await reader.consent(false);
    const result = await reader.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    expect(result.snapshot.pending).toEqual([]);
    expect(result.snapshot.records).toEqual(records);
    expect(result.snapshot.consent).toBe(false);
    expect(await reader.listConflicts()).toEqual([]);
  });

  it.each(orders)(
    'loadWinner: X=$first accepted=$accepted, Y=$second, publish $time',
    async ({ first, second, time, accepted }) => {
      const owner = crypto.randomUUID();
      const service = connect(owner);
      const store = createMemoryStore();
      const { records, edit } = makeRecords();
      const blank = await store.consent(owner, 'writer', true);
      const initial = await store.commit(owner, 'writer', blank, records, blank.selection, 'seed');
      expect(await service.publish(owner, initial.pending[0]))
        .toEqual({ kind: 'acknowledged', changeId: 'seed' });
      const base = await store.settle(owner, 'writer', 'seed', 'saved');
      const local = edit(first, first === 'deletion' ? 'second' : 'first');
      const pending = await store.commit(owner, 'writer', base, local, base.selection, 'X');
      const processRequest = await dispatch(store, service, owner, pending);
      const expected = second ? edit(second, 'second') : local;

      // 送信したタブの受領処理を、別のタブの読み込みが終わるまで待たせる。
      async function publish() {
        if (accepted) {
          expect(await processRequest())
            .toEqual({ kind: 'acknowledged', changeId: 'X' });
        }
        if (!second) return;
        const source = accepted ? { ...pending, pending: [] } : base;
        const next = advanceStoreSnapshot(source, expected, source.selection, 'Y');
        expect(await service.publish(owner, next.pending.at(-1)!))
          .toEqual({ kind: 'acknowledged', changeId: 'Y' });
        if (!accepted) expect(await processRequest()).toEqual({ kind: 'conflict' });
      }

      let reads = 0;
      const receipts: boolean[] = [];
      const submitted: string[] = [];
      const remote: LibraryRemote = {
        async isAcknowledged(user, id) {
          const result = await service.isAcknowledged(user, id);
          if (id === 'X' && typeof result === 'boolean') receipts.push(result);
          return result;
        },
        async read(user) {
          reads++;
          if (reads === 1 && time === 'before read') await publish();
          const result = await service.read(user);
          if (reads === 1 && time === 'after read') await publish();
          return result;
        },
        async publish(user, row) {
          submitted.push(row.id);
          return service.publish(user, row);
        },
      };
      const statuses: SaveStatus[] = [];
      const reader = createLibraryClient({ store, remote, clientId: 'reader',
        createChangeId: () => crypto.randomUUID(), onStatus: status => statuses.push(status) });
      await reader.open(owner);
      if (time === 'before receipt') await publish();
      const result = await reader.loadWinner();
      if (result.kind !== 'loaded') throw new Error(result.code);
      expect(receipts[0]).toBe(time === 'before receipt');
      expect(receipts.at(-1)).toBe(accepted);
      if (time === 'after read') expect(reads).toBeGreaterThan(1);
      expect(isDeepStrictEqual(result.snapshot.records, expected)).toBe(true);
      expect(result.snapshot.revisions[route]).toBe(second ? 'Y' : 'X');
      expect(result.snapshot.pending.map(row => row.id)).toEqual([]);
      expect(result.snapshot.conflict).toBe(false);
      expect(result.archivedChangeIds).toEqual(accepted ? [] : ['X']);
      expect(result.copies.map(copy => copy.id)).toEqual(accepted ? [] : ['X']);
      if (!accepted) {
        expect(result.copies[0]).toMatchObject({ outcome: 'uncertain', awaitingReceipt: true });
        checkExport({ ...base, records: result.copies[0].records }, local);
      }

      const writer = await store.settle(owner, 'writer', 'X', accepted ? 'saved' : 'conflict');
      if (accepted) {
        expect(writer.conflict).toBe(false);
        expect(isDeepStrictEqual(writer.records, expected)).toBe(true);
      }
      await reader.retry();
      expect(submitted).toEqual([]);
      expect(statuses.at(-1)).toEqual({ kind: 'saved' });
      const copies = await reader.listConflicts();
      expect(copies.map(row => row.id)).toEqual(accepted ? [] : ['X']);
      if (!accepted) {
        expect(copies[0]).toMatchObject({ outcome: 'rejected', awaitingReceipt: false });
        expect(isDeepStrictEqual(copies[0].records, local)).toBe(true);
      }
      const shared = await store.readShared(owner);
      expect(shared.conflict).toBe(false);
      expect(shared.pending.map(row => row.id)).toEqual([]);
      const downloaded = await service.read(owner);
      if (downloaded.kind !== 'loaded') throw new Error(downloaded.code);
      expect(isDeepStrictEqual(downloaded.image.records, expected)).toBe(true);
      expect(shared.revisions).toEqual(downloaded.image.revisions);
      expect(isDeepStrictEqual(shared.records, expected)).toBe(true);
    },
  );
}
