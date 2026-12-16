import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { MAX_RECORD_BYTES, recordKey, type StoreSnapshot } from '../../src/library';
import { LocalStorageFailure } from '../../src/library/localFailure';
import * as conflicts from '../../src/library/storeConflicts';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { checkCopy, prepareRecovery, type Connect } from './recoveryBoundaryScene';

export function testRecoveryFailure(connect: Connect) {
  it('aborts the IndexedDB write when switching owners before commit', async () => {
    const database = createIndexedDbStore('switch', new IDBFactory());
    const { owner, other, otherBase, queue, openClient, checkIsolation, submitted }
      = await prepareRecovery(connect, database);
    const local = await queue();
    const reader = openClient('reader');
    await reader.open(owner);
    const put = IDBObjectStore.prototype.put;
    let opened: Promise<StoreSnapshot> | undefined;
    try {
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
        function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
          const request = put.call(this, value, key);
          opened = reader.open(other);
          return request;
        });
      expect((await reader.loadWinner()).kind).toBe('failed');
      expect(await opened).toEqual(otherBase);
      await checkIsolation();
      expect(await reader.open(owner)).toEqual(local);
      expect(await reader.listConflicts()).toEqual([]);
      expect(submitted).toEqual([]);
    } finally {
      vi.restoreAllMocks();
      reader.close();
      await database.close();
    }
  });

  it.each(['download', 'size', 'copy', 'IndexedDB'])(
    'preserves the owner partition across restart on %s failure', async failure => {
      const factory = new IDBFactory();
      const database = createIndexedDbStore('boundary', factory);
      const { owner, base, remote, store, edit, queue, openClient, checkIsolation, submitted }
        = await prepareRecovery(connect, database);
      const local = await queue();
      const losing = edit('route', 'losing');
      const original = await store.commit(owner, 'loser', base, losing, base.selection, 'losing');
      const copies = await store.listConflicts(owner);
      expect(copies.map(copy => copy.id)).toEqual(['losing']);
      const reader = openClient('reader');
      await reader.open(owner);
      let injected = false;
      const read = remote.read;
      try {
        if (failure === 'download' || failure === 'size') {
          vi.spyOn(remote, 'read').mockImplementationOnce(async user => {
            const response = await read(user);
            if (response.kind === 'failed') return response;
            injected = true;
            if (failure === 'download') return { kind: 'failed', code: 'offline' };
            const image = response.image;
            const oversized = 'x'.repeat(MAX_RECORD_BYTES + 1);
            const records = { ...image.records, [recordKey('route', 'route')]: oversized };
            return { kind: 'loaded', image: { ...image, records } };
          });
        } else if (failure === 'copy') {
          vi.spyOn(conflicts, 'archiveLoss').mockImplementationOnce(() => {
            injected = true;
            throw new Error('copy failed');
          });
        } else {
          const put = IDBObjectStore.prototype.put;
          vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
            function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
              const request = put.call(this, value, key);
              injected = true;
              this.transaction.abort();
              return request;
            });
        }
        if (failure === 'IndexedDB') {
          await expect(reader.loadWinner()).rejects.toBeInstanceOf(LocalStorageFailure);
          expect(reader.failed()).toBe(true);
          await expect(reader.listConflicts()).rejects.toBeInstanceOf(LocalStorageFailure);
          expect(await store.listConflicts(owner)).toEqual(copies);
        } else {
          expect((await reader.loadWinner()).kind).toBe('failed');
          expect(reader.failed()).toBe(false);
          expect(await reader.listConflicts()).toEqual(copies);
        }
        expect(injected).toBe(true);
        expect(submitted).toEqual([]);
        await checkIsolation();
      } finally {
        vi.restoreAllMocks();
        reader.close();
        await database.close();
      }
      const restarted = createIndexedDbStore('boundary', factory);
      try {
        expect(await restarted.readShared(owner)).toEqual(local);
        expect(await restarted.read(owner, 'loser')).toEqual(original);
        expect(await restarted.listConflicts(owner)).toEqual(copies);
        await checkCopy(restarted, owner, 'losing', losing);
      } finally {
        await restarted.close();
      }
    });
}
