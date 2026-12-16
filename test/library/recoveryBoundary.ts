import { expect, it } from 'vitest';
import {
  addLibraryRoute, createLibraryClient, encodeLibrary, readLibrary, recordKey,
  type StoreSnapshot,
} from '../../src/library';
import { findUpload } from '../../src/library/publication';
import { valueOf } from '../core/helpers/branchRoute';
import { getLocalFailure, LocalStorageFailure } from '../../src/library/localFailure';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import {
  checkCopy, editEnvironment, interceptTransaction, prepareRecovery, type Connect,
} from './recoveryBoundaryScene';
import { testRecoveryFailure } from './recoveryBoundaryFailure';

const timings = ['before', 'after'] as const;

export function testRecoveryBoundary(connect: Connect) {
  testRecoveryFailure(connect);

  it.each(timings)('switches owner %s the recovery transaction without crossing partitions',
    async timing => {
      const { queue, owner, other, otherBase, store, base, openClient, checkIsolation, submitted }
        = await prepareRecovery(connect);
      const local = await queue();
      let second: StoreSnapshot | undefined;
      const reader = openClient('reader', interceptTransaction(store, timing, async () => {
        second = await reader.open(other);
      }));
      await reader.open(owner);
      expect((await reader.loadWinner()).kind).toBe('failed');
      expect(second).toEqual(otherBase);
      expect(await reader.listConflicts()).toEqual([]);
      await checkIsolation();
      const reopened = await reader.open(owner);
      if (timing === 'before') {
        expect(reopened).toEqual(local);
        expect(await reader.listConflicts()).toEqual([]);
      } else {
        expect(reopened.records).toEqual(base.records);
        expect(reopened.revisions).toEqual(base.revisions);
        expect(reopened.pending).toEqual([]);
        await checkCopy(store, owner, 'X', local.records);
      }
      expect(submitted).toEqual([]);
    });

  it.each(timings)('T63 #27: selected memory-only route stays private on switch %s write failure',
    async timing => {
      const { owner, other, otherBase, store, selection, edit, queue, openClient, checkIsolation,
        remote }
        = await prepareRecovery(connect);
      const local = await queue();
      let second: StoreSnapshot | undefined;
      const memoryOnly = new Map();
      const writer = createLibraryClient({ memoryOnly, clientId: 'writer', remote,
        createChangeId: () => 'writer-edit',
        store: { ...store, async commit() {
          if (timing === 'before') second = await writer.open(other);
          throw new Error('disk full');
        } },
      });
      const memory = edit('route', 'memory');
      const pending = writer.save(await writer.open(owner), memory, selection);
      await expect(pending).rejects.toBeInstanceOf(LocalStorageFailure);
      const files = checkFrozen(memoryOnly, owner, memory, local.records);
      if (timing === 'after') second = await writer.open(other);
      expect(second).toEqual(otherBase);
      expect(getLocalFailure(memoryOnly, other)).toBeUndefined();
      expect(await writer.listConflicts()).toEqual([]);
      const reader = openClient('reader');
      await reader.open(owner);
      expect((await reader.loadWinner()).kind).toBe('loaded');
      await checkCopy(store, owner, 'X', local.records);
      await expect(writer.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, owner, memory, local.records)).toEqual(files);
      expect(writer.failed()).toBe(true);
      await checkIsolation();
    });

  it.each(timings)('preserves a second writer committing %s the recovery transaction',
    async timing => {
      const { store, owner, openClient, queue, edit, checkIsolation, submitted, remote }
        = await prepareRecovery(connect);
      const local = await queue();
      let written: StoreSnapshot | undefined;
      const reader = openClient('reader', interceptTransaction(store, timing, async () => {
        const current = await store.readShared(owner);
        const records = editEnvironment(current, edit('environment', 'second'));
        written = await store.commit(owner, 'writer', current, records, current.selection, 'Y');
      }));
      await reader.open(owner);
      const result = await reader.loadWinner();
      expect(written?.pending.at(-1)?.id).toBe('Y');
      if (timing === 'before') {
        expect(result.kind).toBe('failed');
        expect(await store.listConflicts(owner)).toEqual([]);
        expect((await store.readShared(owner)).pending.map(change => change.id)).toEqual(['X', 'Y']);
      } else {
        expect(result).toMatchObject({ kind: 'loaded', archivedChangeIds: ['X'] });
        expect((await store.readShared(owner)).pending.map(change => change.id)).toEqual(['Y']);
        await checkCopy(store, owner, 'X', local.records);
      }
      for (const id of ['writer', 'reader', 'fresh']) {
        expect(await store.read(owner, id)).toEqual(written);
      }
      await checkIsolation();
      expect(submitted).toEqual([]);
      if (timing === 'after') {
        const writer = openClient('writer');
        await writer.open(owner);
        await writer.retry();
        expect(submitted).toEqual(['Y']);
        expect((await store.readShared(owner)).pending).toEqual([]);
        const result = await remote.read(owner);
        if (result.kind === 'failed') throw new Error(result.code);
        expect(result.image.records).toEqual(written?.records);
        await checkCopy(store, owner, 'X', local.records);
      }
    });

  it('refuses a stale independent edit without restoring the old queue',
    async () => {
      const { store, owner, openClient, base, queue, edit, submitted } = await prepareRecovery(connect);
      const local = await queue();
      const writer = openClient('writer');
      const stale = await writer.open(owner);
      const reader = openClient('reader');
      await reader.open(owner);
      expect((await reader.loadWinner()).kind).toBe('loaded');
      const records = editEnvironment(stale, edit('environment', 'late'));
      const result = await writer.save(stale, records, stale.selection);
      await writer.whenIdle();
      expect(result.refusal?.code).toBe('stale-library');
      await checkCopy(store, owner, 'X', local.records);
      expect((await store.readShared(owner)).records).toEqual(base.records);
      expect((await store.readShared(owner)).pending).toEqual([]);
      expect(submitted).toEqual([]);
    });

  it('never starts a selected upload after recovery during its guard receipt check', async () => {
    const { store, owner, base, openClient, remote, submitted } = await prepareRecovery(connect);
    const library = readLibrary(base.records);
    const route = library.routes[0];
    const held = valueOf(addLibraryRoute(library, { ...route, id: 'held' }));
    const creation = valueOf(encodeLibrary(held));
    const broken = { ...creation, [recordKey('card', 'held', '90001')]: ' {' };
    const sibling = valueOf(addLibraryRoute(readLibrary(broken), { ...route, id: 'sibling' }));
    const records = valueOf(encodeLibrary(sibling));
    let current = base;
    for (const [id, next] of Object.entries({ X: creation, damage: broken, Y: records })) {
      current = await store.commit(owner, 'writer', current, next, current.selection, id);
    }
    expect(findUpload(current, true, new Set())?.id).toBe('Y');
    const reader = openClient('reader');
    await reader.open(owner);
    let recovered = false;
    const worker = openClient('worker', store, {
      ...remote, async isAcknowledged(user, id) {
        if (id === 'X' && !recovered) recovered = (await reader.loadWinner()).kind === 'loaded';
        return remote.isAcknowledged(user, id);
      },
    });
    await worker.open(owner);
    await worker.retry();
    expect(recovered).toBe(true);
    expect(submitted).toEqual([]);
    expect((await store.readShared(owner)).pending).toEqual([]);
    expect((await store.readShared(owner)).records).toEqual(base.records);
    await checkCopy(store, owner, 'X', creation);
    await checkCopy(store, owner, 'damage', broken);
    await checkCopy(store, owner, 'Y', records);
  });

  it('checks a selected ordinary edit again before starting publication', async () => {
    const { store, owner, base, queue, openClient, submitted } = await prepareRecovery(connect);
    const local = await queue();
    const reader = openClient('reader');
    await reader.open(owner);
    let recovered = false;
    const worker = openClient('worker', {
      ...store, async startPublication(user, selected, start, id, active) {
        if (!recovered) recovered = (await reader.loadWinner()).kind === 'loaded';
        return store.startPublication!(user, selected, start, id, active);
      },
    });
    await worker.open(owner);
    await worker.retry();
    expect(recovered).toBe(true);
    expect(submitted).toEqual([]);
    expect((await store.readShared(owner)).pending).toEqual([]);
    expect((await store.readShared(owner)).records).toEqual(base.records);
    await checkCopy(store, owner, 'X', local.records);
  });

  it('only explicit signed-in recovery archives the owner queue', async () => {
    const { owner, openClient, store, queue, submitted } = await prepareRecovery(connect);
    const local = await queue();
    const reader = openClient('reader');
    await reader.open(owner);
    await reader.refreshReceipts();
    expect(await store.read(owner, 'viewer')).toEqual(local);
    expect(await reader.listConflicts()).toEqual([]);
    const blank = await reader.open(null);
    const guest = await reader.save(blank, local.records, local.selection);
    expect((await reader.loadWinner()).kind).toBe('loaded');
    expect(await store.readShared(null)).toEqual(guest);
    expect(await reader.listConflicts()).toEqual([]);
    expect(await reader.open(owner)).toEqual(local);
    expect(await reader.listConflicts()).toEqual([]);
    expect(submitted).toEqual([]);
  });
}
