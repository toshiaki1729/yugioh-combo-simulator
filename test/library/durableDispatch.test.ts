import { IDBObjectStore } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import type { StorePartition } from '../../src/library/store';
import { prepareDispatch } from './durableDispatchScene';
import { restoreFrozen } from './frozenInputs';
import { checkExport, setupClient } from './syncScene';

const owner = 'A';

it.each(['edit', 'confirmed deletion'] as const)(
  'C75: abort after successful dispatch put keeps the %s pending and exportable without sending X',
  async operation => {
    const { connect, client, store, memoryOnly, remote, queued, original, changed }
      = await prepareDispatch(operation);
    const put = IDBObjectStore.prototype.put;
    const events: string[] = [];
    const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
      function (this: IDBObjectStore, value, key) {
        const request = put.call(this, value, key);
        this.transaction.addEventListener('abort', () => events.push('abort'));
        this.transaction.addEventListener('complete', () => events.push('complete'));
        request.onsuccess = () => {
          events.push('success');
          this.transaction.abort();
        };
        return request;
      });
    try {
      expect(await client.retry()).toBe(false);
    } finally {
      write.mockRestore();
    }
    expect(events).toEqual(['success', 'abort']);
    expect(remote.requests.map(row => row.change.id)).toEqual(['seed']);
    expect(client.failed()).toBe(true);
    await restoreFrozen(memoryOnly, owner, changed);
    client.close();
    await store.close();
    const fresh = connect();
    expect(await fresh.readShared(owner)).toEqual(queued);
    const reader = setupClient(fresh, remote, 'reader').client;
    checkExport(await reader.open(owner), changed);
    const result = await reader.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    expect(result.snapshot.records).toEqual(original);
    expect(result.copies).toMatchObject([{
      id: 'X', outcome: 'unsubmitted', awaitingReceipt: false, records: changed,
    }]);
    expect((await reader.readCopies()).unresolvedIds).toEqual([]);
    expect((await remote.read(owner)).image.records).toEqual(original);
    expect(await remote.isAcknowledged(owner, 'X')).toBe(false);
    reader.close();
  });

it.each(['owner switch', 'consent withdrawal', 'winner recovery'] as const)(
  'C75: rechecks after the evidence commits and cancels dispatch on %s',
  async interruption => {
    const { connect, client, remote, changed } = await prepareDispatch('confirmed deletion');
    const peer = connect();
    await peer.readShared(owner);
    const { image } = await remote.read(owner);
    let intervening: Promise<unknown> | undefined;
    const put = IDBObjectStore.prototype.put;
    const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
      function (this: IDBObjectStore, value: StorePartition, key) {
        const request = put.call(this, value, key);
        this.transaction.addEventListener('complete', () => {
          if (interruption === 'owner switch') intervening = client.open('B');
          if (interruption === 'consent withdrawal') intervening = peer.consent(owner, 'peer', false);
          if (interruption === 'winner recovery') {
            intervening = peer.reconcile!(owner, 'peer', value.current, image, () => true);
          }
        });
        return request;
      });
    try {
      expect(await client.retry()).toBe(false);
      expect(await intervening).toBeDefined();
    } finally {
      write.mockRestore();
    }
    expect(remote.requests.map(row => row.change.id)).toEqual(['seed']);
    const copies = await peer.readCopies!(owner, true);
    expect(copies.unresolvedIds).toEqual([]);
    const archived = interruption === 'winner recovery';
    expect(archived ? copies.copies : copies.pending).toMatchObject([{
      id: 'X', outcome: 'unsubmitted', awaitingReceipt: false, records: changed,
    }]);
    expect((await peer.readShared(owner)).records).toEqual(archived ? image.records : changed);
    expect((await peer.readShared('B')).records).toEqual({});
    expect(client.failed()).toBe(false);
  });

it('C75: cancelling a retry preserves an earlier uncertain attempt for the same ID', async () => {
  const { store, client, remote, queued } = await prepareDispatch('edit');
  remote.next = 'offline';
  expect(await client.retry()).toBe(true);
  const stop = store.watchReceipts!(() => client.suspendPublication());
  try {
    expect(await client.retry()).toBe(false);
  } finally {
    stop();
  }
  expect(remote.requests.map(row => row.change.id)).toEqual(['seed', 'X']);
  const reader = setupClient(store, remote, 'reader').client;
  await reader.open(owner);
  const result = await reader.loadWinner();
  if (result.kind !== 'loaded') throw new Error(result.code);
  expect(result.snapshot.unresolvedIds).toEqual(['X']);
  expect(result.copies).toMatchObject([{
    id: 'X', outcome: 'uncertain', awaitingReceipt: true, records: queued.records,
  }]);
  reader.close();
});

it.each(['quota', 'conflict'] as const)(
  'C75: cancelling a retry keeps a concurrent %s refusal for the earlier dispatch',
  async reason => {
    const { store, queued, client } = await prepareDispatch('edit');
    const start = vi.fn();
    expect(await store.startPublication!(owner, queued, start, 'X')).toBe(true);
    const [attempt] = start.mock.calls[0];
    // 先行分を照合し直す競合では、待ち行列の変更自体にはまだ競合の印が付かない。
    const stop = store.watchReceipts!(() => {
      stop();
      client.suspendPublication();
      void store.settle(owner, 'first', 'X', reason, queued.pending[0], reason === 'conflict', attempt);
    });
    expect(await client.retry()).toBe(false);
    const { pending } = await store.readCopies!(owner, true);
    expect(pending).toMatchObject([{ id: 'X', outcome: 'rejected', awaitingReceipt: false }]);
    expect((await store.readShared(owner)).settled?.X).toBe(reason);
  });
