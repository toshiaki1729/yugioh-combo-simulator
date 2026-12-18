import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, onTestFinished, vi } from 'vitest';
import {
  createLibraryClient, createMemoryStore, type LibraryStore, type StoreOwner, type StoreSnapshot,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { FakeRemote, makeRecords } from './syncScene';

export const adapters = ['injected', 'IndexedDB'] as const;
export type Adapter = typeof adapters[number];

const reads = ['read', 'readShared', 'readCopies', 'listConflicts', 'listPendingChanges'] as const;
export const operations = [...reads, 'commit', 'select', 'consent', 'removeConflict',
  'startPublication', 'settle', 'retainReceipts', 'reconcile'] as const;
type Operation = typeof operations[number];

export function createAdapter(adapter: Adapter) {
  if (adapter === 'injected') return createMemoryStore();
  const store = createIndexedDbStore('failure', new IDBFactory());
  onTestFinished(() => store.close());
  return store;
}

// 通常のアダプターで処理を始め、対象の要求に限って実際のトランザクションを中止する。
function abortRequest(operation: Operation) {
  const prototype = IDBObjectStore.prototype;
  if (reads.some(name => name === operation)) {
    const get = prototype.get;
    return vi.spyOn(prototype, 'get').mockImplementationOnce(function (this: IDBObjectStore, key) {
      const request = get.call(this, key);
      this.transaction.abort();
      return request;
    });
  }
  const put = prototype.put;
  return vi.spyOn(prototype, 'put').mockImplementationOnce(
    function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key);
      this.transaction.abort();
      return request;
    });
}

export async function prepareFailure(adapter: Adapter, operation: Operation) {
  const raw = createAdapter(adapter);
  const owner = 'A';
  const tab = 'writer';
  const remote = new FakeRemote();
  const { records, edit } = makeRecords();
  const blank = await raw.consent(owner, tab, true);
  const initial = await raw.commit(owner, tab, blank, records, blank.selection, 'X');
  if (operation === 'retainReceipts') {
    expect((await remote.publish(owner, initial.pending[0])).kind).toBe('acknowledged');
  }
  const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
  let remaining = 0;
  let count = 0;
  const store: LibraryStore = { ...raw,
    async [operation](...args: unknown[]) {
      const execute = () => Reflect.apply(raw[operation]!, raw, args);
      if (!remaining) return execute();
      remaining--;
      count++;
      if (adapter === 'injected') throw new Error('storage unavailable');
      const abort = abortRequest(operation);
      try {
        return await execute();
      } finally {
        abort.mockRestore();
      }
    },
  };
  if (operation === 'listConflicts' || operation === 'listPendingChanges') delete store.readCopies;
  const client = createLibraryClient({ store, memoryOnly, remote, clientId: tab,
    createChangeId: () => 'Y' });
  onTestFinished(() => client.close());
  const base = await client.open(owner);
  const next = edit('route', 'Y');
  function fail(times = Infinity) { remaining = times; }
  async function run() {
    switch (operation) {
      case 'read': return client.catchUp();
      case 'readShared': return client.listHeldChanges();
      case 'readCopies': return client.readCopies();
      case 'listConflicts': return client.listConflicts();
      case 'listPendingChanges': return client.listPendingChanges();
      case 'commit': return client.save(base, next, base.selection);
      case 'select': return client.select({ ...base.selection, deckId: 'small' });
      case 'consent': return client.consent(false);
      case 'removeConflict': return client.removeConflict('loser');
      case 'startPublication':
      case 'settle': return client.retry();
      case 'retainReceipts': return client.refreshReceipts();
      case 'reconcile': return client.loadWinner();
    }
  }
  return { client, raw, memoryOnly, owner, base, next, remote, run, fail, count: () => count };
}
