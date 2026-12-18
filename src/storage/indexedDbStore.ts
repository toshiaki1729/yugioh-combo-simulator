import { createReceiptEvents } from '../library/receiptEvents';
import { CancelledTransaction } from '../library/storageGuard';
import { createLibraryStore, type StorePartition, type StoreTransaction } from '../library/store';

const DATABASE_NAME = 'combo-simulator';
const DATABASE_VERSION = 1;
const PARTITIONS = 'partitions';

function openDatabase(name: string, factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, DATABASE_VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(PARTITIONS);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

/** 変更の本文と送信待ちの一覧を同じ区画に入れ、完了通知まで保存済みにしない。 */
export function createIndexedDbStore(name = DATABASE_NAME, factory?: IDBFactory) {
  let connection: Promise<IDBDatabase> | undefined;
  const transact: StoreTransaction = async (owner, mode, run) => {
    connection ??= openDatabase(name, factory ?? indexedDB);
    const database = await connection;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(PARTITIONS, mode);
      const store = transaction.objectStore(PARTITIONS);
      const key = JSON.stringify(owner);
      const request: IDBRequest<StorePartition | undefined> = store.get(key);
      transaction.onabort = () => reject(transaction.error);
      request.onsuccess = () => {
        try {
          const { value, update, isActive, onWrite } = run(request.result);
          if (update) {
            const write = store.put(update, key);
            write.addEventListener('success', () => {
              if (isActive && !isActive()) {
                transaction.onabort = () => reject(new CancelledTransaction());
                transaction.abort();
              }
            });
          }
          transaction.oncomplete = () => {
            try {
              if (update) onWrite?.();
              resolve(value);
            } catch (error) {
              reject(error);
            }
          };
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
    });
  };
  const events = createReceiptEvents();
  const channelName = name + '-receipts';
  let channel: BroadcastChannel | undefined;
  const store = createLibraryStore(transact, {
    watch(listener) {
      if (!channel && typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(channelName);
        channel.onmessage = events.notify;
      }
      return events.watch(listener);
    },
    notify() {
      events.notify();
      if (typeof BroadcastChannel === 'undefined') return;
      // 画面を閉じた後に届いた応答も、同じ区画を開いているほかのタブに伝える。
      const sender = channel ?? new BroadcastChannel(channelName);
      sender.postMessage(null);
      if (!channel) sender.close();
    },
  });
  return {
    ...store,
    async close() {
      channel?.close();
      channel = undefined;
      const database = await connection;
      database?.close();
      connection = undefined;
    },
  };
}
