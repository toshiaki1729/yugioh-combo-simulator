import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createLibraryClient, createMemoryStore } from '../../src/library';
import {
  getLocalFailure, LocalStorageFailure, watchLocalFailures,
} from '../../src/library/localFailure';
import { getChangeOutcome } from '../../src/library/saveStatus';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { checkFrozen } from './frozenInputs';
import { adapters, operations, prepareFailure } from './localFailureScene';
import { setupClient } from './syncScene';

for (const adapter of adapters) {
  it.each(operations)(`local failure: ${adapter} %s freezes only this owner and tab`,
    async operation => {
      const { client, raw, memoryOnly, owner, base, next, remote, run, count, fail }
        = await prepareFailure(adapter, operation);
      const change = vi.fn();
      onTestFinished(watchLocalFailures(memoryOnly, change));
      if (operation === 'settle') remote.next = 'quota';
      fail();
      if (operation === 'startPublication' || operation === 'settle' || operation === 'read') {
        await run();
      } else {
        await expect(run()).rejects.toBeInstanceOf(LocalStorageFailure);
      }
      expect(count()).toBeGreaterThan(0);
      expect(client.failed()).toBe(true);
      expect(change).toHaveBeenCalledTimes(1);
      const expected = operation === 'commit' ? [next, base.records] : [base.records];
      const files = checkFrozen(memoryOnly, owner, ...expected);
      const recovery = client.failure();
      expect(recovery).toBe(getLocalFailure(memoryOnly, owner));
      const sent = operation === 'settle' || operation === 'retainReceipts' ? ['X'] : [];
      expect(remote.requests.map(row => row.change.id)).toEqual(sent);
      fail(0);
      await expect(client.save(base, next, base.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
      await expect(client.select(base.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
      await expect(client.consent(true)).rejects.toBeInstanceOf(LocalStorageFailure);
      await expect(client.removeConflict('X')).rejects.toBeInstanceOf(LocalStorageFailure);
      await expect(client.loadWinner()).rejects.toBeInstanceOf(LocalStorageFailure);
      await expect(client.refreshReceipts()).rejects.toBeInstanceOf(LocalStorageFailure);
      await expect(client.retry()).resolves.toBe(false);
      expect(remote.requests.map(row => row.change.id)).toEqual(sent);
      const independent = await client.open(null);
      expect(client.failure()).toBeUndefined();
      expect(getLocalFailure(memoryOnly, null)).toBeUndefined();
      expect(client.failed()).toBe(false);
      expect((await client.save(independent, next, base.selection)).records).toEqual(next);
      await expect(client.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(client.failure()).toBe(recovery);
      expect(change).toHaveBeenCalledTimes(1);
      expect(checkFrozen(memoryOnly, owner, ...expected)).toEqual(files);
      const otherTab = setupClient(raw, remote, 'other').client;
      const restored = await otherTab.open(owner);
      expect(restored.records).toEqual(base.records);
      expect(restored.pending.map(row => row.id)).toEqual(['X']);
      if (operation === 'settle') expect(getChangeOutcome(restored, 'X')).toBe('uncertain');
      else expect(getChangeOutcome(restored, 'X')).toBe('unsubmitted');
      expect((await otherTab.save(restored, next, base.selection)).records).toEqual(next);
      await otherTab.whenIdle();
      expect((await raw.readShared(owner)).pending).toEqual([]);
      expect(checkFrozen(memoryOnly, owner, ...expected)).toEqual(files);
      otherTab.close();
    });

  it.each(['read', 'readCopies', 'settle', 'retainReceipts'] as const)(
    `local failure: ${adapter} recovers a transient %s error without freezing`,
    async operation => {
      const { client, memoryOnly, owner, raw, fail, count, run, remote, base }
        = await prepareFailure(adapter, operation);
      if (operation === 'settle') remote.next = 'quota';
      fail(1);
      await run();
      expect(count()).toBe(1);
      expect(client.failed()).toBe(false);
      expect(getLocalFailure(memoryOnly, owner)).toBeUndefined();
      expect((await client.select(base.selection)).records).toEqual(base.records);
      const durable = await raw.readShared(owner);
      if (operation === 'settle') expect(getChangeOutcome(durable, 'X')).toBe('rejected');
      if (operation === 'retainReceipts') {
        expect(getChangeOutcome(durable, 'X')).toBe('acknowledged');
        expect(durable.pending).toEqual([]);
      }
    });

  it(`local failure: ${adapter} successful receipt fallback avoids failure entry`, async () => {
    const { client, memoryOnly, owner, raw, fail, count, run, remote }
      = await prepareFailure(adapter, 'settle');
    fail();
    await run();
    expect(count()).toBe(1);
    expect(getLocalFailure(memoryOnly, owner)).toBeUndefined();
    expect(getChangeOutcome(await raw.readShared(owner), 'X')).toBe('acknowledged');
    expect(remote.requests.map(row => row.change.id)).toEqual(['X']);
    expect(client.failed()).toBe(false);
  });

  it(`local failure: ${adapter} opening fails without inventing a blank export`, async () => {
    const factory = new IDBFactory();
    const denied = new DOMException('unavailable', 'SecurityError');
    const database = createIndexedDbStore('blocked', factory);
    const memory = createMemoryStore();
    if (adapter === 'IndexedDB') {
      vi.spyOn(factory, 'open').mockImplementation(() => { throw denied; });
    } else {
      vi.spyOn(memory, 'read').mockRejectedValue(denied);
    }
    const store = adapter === 'IndexedDB' ? database : memory;
    const memoryOnly = new Map();
    const client = createLibraryClient({ store, memoryOnly, clientId: 'writer',
      createChangeId: () => 'unused' });
    await expect(client.open(null)).rejects.toBeInstanceOf(LocalStorageFailure);
    expect(getLocalFailure(memoryOnly, null)?.files).toEqual([]);
    expect(getLocalFailure(memoryOnly, 'A')).toBeUndefined();
    vi.restoreAllMocks();
    await expect(client.open(null)).rejects.toBeInstanceOf(LocalStorageFailure);
    const fresh = adapter === 'IndexedDB' ? createIndexedDbStore('blocked', factory) : undefined;
    expect((await setupClient(fresh ?? memory).client.open(null)).records).toEqual({});
    await fresh?.close();
  });
}
