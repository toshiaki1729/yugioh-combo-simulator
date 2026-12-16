import { IDBFactory } from 'fake-indexeddb';
import { expect, onTestFinished, vi } from 'vitest';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';

// 実際の通知と、それを受けて発行した読み取りを数える。画面に期待値が出るまで待たない。
export function createTabs() {
  const name = crypto.randomUUID();
  const factory = new IDBFactory();
  const posts = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
  const reads = new Set<Promise<unknown>>();
  function track<Value>(read: Promise<Value>) {
    reads.add(read);
    void read.finally(() => reads.delete(read));
    return read;
  }
  function tab() {
    const store = createIndexedDbStore(name, factory);
    const { read, readCopies, watchReceipts } = store;
    let delivered = 0;
    let skipped = 0;
    let suspended = false;
    store.read = (...args) => track(read(...args));
    store.readCopies = (...args) => track(readCopies!(...args));
    store.watchReceipts = listener => watchReceipts!(() => {
      if (suspended) {
        skipped++;
        return;
      }
      delivered++;
      listener();
    });
    return {
      store, suspend() { suspended = true; }, resume() { suspended = false; },
      count() { return delivered + skipped; }, skipped() { return skipped; },
    };
  }
  const first = tab();
  const second = tab();
  onTestFinished(async () => {
    await Promise.all([first.store.close(), second.store.close()]);
    posts.mockRestore();
  });
  async function drainReads() {
    while (reads.size) await Promise.all(reads);
  }
  function barrier() {
    const before = posts.mock.calls.length;
    const firstCount = first.count();
    const secondCount = second.count();
    return async (closedWriter = false) => {
      // 公開処理は IndexedDB の書き込み成功時に始まり、通知はトランザクションの完了時に届く。
      await vi.waitFor(() => expect(posts.mock.calls.length).toBeGreaterThan(before),
        { timeout: 2000, interval: 5 });
      const sent = posts.mock.calls.slice(before);
      for (const payload of sent) expect(payload).toEqual([null]);
      await vi.waitFor(() => {
        if (!closedWriter) expect(first.count() - firstCount).toBe(sent.length);
        expect(second.count() - secondCount).toBe(sent.length);
      }, { timeout: 3000, interval: 5 });
      await drainReads();
    };
  }
  return { first, second, barrier, drainReads };
}
