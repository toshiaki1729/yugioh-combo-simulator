import { expect } from 'vitest';
import {
  createLibraryClient, createMemoryStore, recordKey,
  type LibraryRecords, type LibraryRemote, type LibraryStore, type StoreSnapshot,
} from '../../src/library';
import { checkExport, makeRecords } from './syncScene';

export type Connect = (owner: string) => Required<LibraryRemote>;

export async function prepareRecovery(connect: Connect, store: LibraryStore = createMemoryStore()) {
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const service = connect(owner);
  const { records, edit } = makeRecords();
  const selection = { deckId: 'small', routeId: 'route', branchId: null };
  const blank = await store.consent(owner, 'writer', true);
  const seeded = await store.commit(owner, 'writer', blank, records, selection, 'seed');
  expect(await service.publish(owner, seeded.pending[0])).toEqual({
    kind: 'acknowledged', changeId: 'seed',
  });
  const base = await store.settle(owner, 'writer', 'seed', 'saved');
  // 別の所有者が同じ変更 ID を使っていても、受領や控えを共有しない。
  const original = await store.readShared(other);
  const otherBase = await store.commit(other, 'other', original, edit('route', 'other'),
    selection, 'X');
  const submitted: string[] = [];
  const owners = new Set<string>();
  const remote: Required<LibraryRemote> = {
    read(user) {
      owners.add(user);
      return service.read(user);
    },
    isAcknowledged(user, id) {
      owners.add(user);
      return service.isAcknowledged(user, id);
    },
    publish(user, change) {
      owners.add(user);
      submitted.push(change.id);
      return service.publish(user, change);
    },
  };
  function openClient(clientId: string, adapter = store, server: LibraryRemote = remote) {
    return createLibraryClient({ store: adapter, remote: server, clientId,
      createChangeId: () => clientId + '-edit' });
  }
  async function queue() {
    return store.commit(owner, 'writer', base, edit('route', 'local'), selection, 'X');
  }
  async function checkIsolation() {
    expect(owners).toEqual(new Set([owner]));
    expect(await store.readShared(other)).toEqual(otherBase);
    expect(await store.listConflicts(other)).toEqual([]);
  }
  return { owner, other, otherBase, store, edit, selection, remote, base, submitted, queue,
    openClient, checkIsolation };
}

export function interceptTransaction(store: LibraryStore, timing: 'before' | 'after',
  action: () => Promise<void>): LibraryStore {
  let intercepted = false;
  return {
    ...store,
    async reconcile(...args) {
      if (intercepted) return store.reconcile!(...args);
      intercepted = true;
      if (timing === 'before') await action();
      const result = await store.reconcile!(...args);
      if (timing === 'after') await action();
      return result;
    },
  };
}

export function editEnvironment(base: StoreSnapshot, next: LibraryRecords) {
  const key = recordKey('environment', 'environment');
  return { ...base.records, [key]: next[key] };
}

export async function checkCopy(store: LibraryStore, owner: string, id: string,
  records: LibraryRecords) {
  const copies = (await store.listConflicts(owner)).filter(copy => copy.id === id);
  expect(copies).toHaveLength(1);
  checkExport({ ...await store.readShared(owner), records: copies[0].records }, records);
}
