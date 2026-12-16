import { expect, it } from 'vitest';
import { createDeckDraft } from '../../src/deck';
import {
  createLibraryClient, createMemoryStore, encodeLibrary, exportLibrary, MAX_EXPORT_BYTES,
  MAX_RECORD_BYTES, readLibrary, type StoreOwner, type StoreSnapshot,
} from '../../src/library';
import { getLocalFailure, LocalStorageFailure } from '../../src/library/localFailure';
import { getChangeOutcome } from '../../src/library/saveStatus';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from './adoptionScene';
import { checkFrozen, expectInactive, restoreFrozen } from './frozenInputs';
import { checkExport, makeRecords, setupClient, startAccount } from './syncScene';
import { createTabs } from './tabDelivery';

for (const owner of ['A', null]) {
  it.each(['identical peer edit', 'restore original bytes'])(
    `T138 R3 #2 C62: ${owner ?? 'guest'} keeps outstanding X after %s and newer Y`,
    async scenario => {
      const { first, second } = createTabs();
      const { records, edit } = makeRecords();
      const { client: peer, remote } = setupClient(second.store, undefined, 'peer');
      const gate = createGate();
      const { client, memoryOnly } = setupClient({ ...first.store, async commit() {
        await gate.paused;
        throw new Error('local write');
      } }, remote, 'writer');
      const blank = await peer.open(owner);
      const initial = owner === null ? blank : await peer.consent(true);
      let shared = await peer.save(initial, records, initial.selection);
      if (scenario === 'restore original bytes') {
        shared = await peer.save(shared, edit('route', 'D'), shared.selection);
      }
      await peer.whenIdle();
      const base = await client.open(owner);
      const x = scenario === 'restore original bytes' ? records : edit('route', 'X');
      const y = edit('route', 'Y');
      expect(base.records).not.toEqual(x);
      const outstanding = client.save(base, x, base.selection);
      for (const next of [x, y]) {
        shared = await peer.save(shared, { ...next }, shared.selection);
        await peer.whenIdle();
        checkExport(await client.select(base.selection), next);
      }
      gate.release();
      await expect(outstanding).rejects.toBeInstanceOf(LocalStorageFailure);
      await restoreFrozen(memoryOnly, owner, x, y);
      checkExport(await first.store.readShared(owner), y);
    });

  for (const explicit of [false, true]) {
    it.each(['held', 'installed'])(
      `T138 R2 #1 C62/C72: ${owner ?? 'guest'} ${explicit ? 'explicit' : 'inferred'} deletion %s at Y failure`,
      async delivery => {
        const { store, base, edit } = await startAccount();
        const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
        if (owner === null) {
          const blank = await store.read(null, 'writer');
          await store.commit(null, 'writer', blank, base.records, blank.selection, 'seed');
        }
        const committed = createGate();
        const release = createGate();
        const ids = ['X', 'Y'];
        const client = createLibraryClient({ clientId: 'writer', memoryOnly,
          createChangeId: () => ids.shift()!, store: { ...store, async commit(...args) {
            if (args[5] === 'Y') throw new Error('local write');
            const result = await store.commit(...args);
            committed.release();
            await release.paused;
            return result;
          } } });
        const original = await client.open(owner);
        const deleted = edit('deletion', 'second');
        const deleting = client.save(original, explicit ? original.records : deleted,
          original.selection, explicit ? { kind: 'route', id: 'route' } : undefined);
        await committed.paused;
        const held = delivery === 'held';
        let installed = original;
        if (!held) {
          release.release();
          installed = await deleting;
          checkExport(installed, deleted);
        }
        const y = edit('environment', 'Y');
        await expect(client.save(original, y, original.selection)).rejects
          .toBeInstanceOf(LocalStorageFailure);
        const files = checkFrozen(memoryOnly, owner, installed.records, y);
        if (held) {
          release.release();
          await expect(deleting).rejects.toBeInstanceOf(LocalStorageFailure);
        }
        checkExport(await client.open('B'), {});
        expect(getLocalFailure(memoryOnly, 'B')).toBeUndefined();
        await expect(client.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
        expect(await restoreFrozen(memoryOnly, owner, installed.records, y)).toEqual(files);
        checkExport(await setupClient(store).client.open(owner), deleted);
      });
  }
}

it('T138 R2 #2 C62/C72: an unobserved local conflict keeps submitted X through failed select',
  async () => {
    const { store, edit } = await startAccount();
    const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
    const committed = createGate();
    const release = createGate();
    const ids = ['D', 'X'];
    const client = createLibraryClient({ clientId: 'writer', memoryOnly,
      createChangeId: () => ids.shift()!, store: { ...store,
        async select() { throw new Error('local write'); },
        async commit(...args) {
          const result = await store.commit(...args);
          if (args[5] === 'X') {
            committed.release();
            await release.paused;
          }
          return result;
        } } });
    const original = await client.open('A');
    const durable = edit('route', 'D');
    const submitted = edit('route', 'X');
    checkExport(await client.save(original, durable, original.selection), durable);
    const conflict = client.saveWithOutcome(original, submitted, original.selection);
    await committed.paused;
    expect((await store.read('A', 'writer')).conflict).toBe(true);
    await expect(client.select(original.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
    const files = checkFrozen(memoryOnly, 'A', durable, submitted);
    release.release();
    await expect(conflict).rejects.toBeInstanceOf(LocalStorageFailure);
    await client.open('B');
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    expect(await restoreFrozen(memoryOnly, 'A', durable, submitted)).toEqual(files);
    checkExport(await store.readShared('A'), durable);
    const restored = await setupClient(store, undefined, 'writer').client.open('A');
    expect(restored.conflict).toBe(true);
    checkExport(restored, submitted);
  });

it.each(['acknowledged', 'rejected', 'uncertain'] as const)(
  'T138 R2 #3 C71/C72: failed select freezes X after %s and reload reads durable evidence',
  async outcome => {
    const { store, remote, edit } = await startAccount();
    const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
    const client = createLibraryClient({ clientId: 'writer', memoryOnly, remote,
      createChangeId: () => 'X',
      store: { ...store, async select() { throw new Error('local write'); } } });
    const original = await client.open('A');
    const first = edit('route', 'X');
    if (outcome === 'rejected') remote.next = 'quota';
    if (outcome === 'uncertain') remote.next = 'lost';
    await client.save(original, first, original.selection);
    await client.whenIdle();
    const durable = await store.readShared('A');
    expect(getChangeOutcome(durable, 'X')).toBe(outcome);
    await expect(client.select(original.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
    await client.open('B');
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    await restoreFrozen(memoryOnly, 'A', first);
    expect(await store.readShared('A')).toEqual(durable);
    const reopened = await setupClient(store, remote, 'writer').client.open('A');
    expect(getChangeOutcome(reopened, 'X')).toBe(outcome);
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'X']);
  });

it('T138 input exports: an installed deletion leaves an exportable empty library', async () => {
  const store = createMemoryStore();
  const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
  const ids = ['seed', 'delete'];
  const client = createLibraryClient({ clientId: 'writer', memoryOnly,
    createChangeId: () => ids.shift()!,
    store: { ...store, async select() { throw new Error('local write'); } } });
  const blank = await client.open(null);
  const saved = await client.save(blank, makeRecords().records, blank.selection);
  const deleted = await client.save(saved, {}, blank.selection);
  expect(deleted.records).toEqual({});
  await expect(client.select(blank.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
  await restoreFrozen(memoryOnly, null, {});
  checkExport(await setupClient(store).client.open(null), {});
});

it('T138 R2 #1 C62: an installed deletion excludes a previous save observed after switching owners',
  async () => {
    const store = createMemoryStore();
    const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
    const ids = ['seed', 'delete'];
    const committed = createGate();
    const release = createGate();
    const client = createLibraryClient({ clientId: 'writer', memoryOnly,
      createChangeId: () => ids.shift()!, store: { ...store,
        async select() { throw new Error('local write'); },
        async commit(...args) {
          const result = await store.commit(...args);
          if (args[5] === 'seed') {
            committed.release();
            await release.paused;
          }
          return result;
        },
      } });
    const blank = await client.open(null);
    const { records } = makeRecords();
    const seed = client.save(blank, records, blank.selection);
    await committed.paused;
    await client.open('B');
    release.release();
    await expectInactive(seed);
    const installed = await client.open(null);
    checkExport(installed, records);
    checkExport(await client.save(installed, {}, blank.selection), {});
    await expect(client.select(blank.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
    await restoreFrozen(memoryOnly, null, {});
    checkExport(await setupClient(store).client.open(null), {});
  });

it('T138 input exports: each independent file imports when their union exceeds MAX_EXPORT_BYTES',
  async () => {
    const { records } = makeRecords();
    const initial = readLibrary(records);
    const count = MAX_EXPORT_BYTES / MAX_RECORD_BYTES / 2 + 1;
    function decks(prefix: string) {
      const decks = Array.from({ length: count }, (_, index) => ({
        ...initial.decks[0], draft: createDeckDraft(prefix + index),
        name: prefix.repeat(MAX_RECORD_BYTES - 4096),
      }));
      return valueOf(encodeLibrary({ ...readLibrary({}), decks }));
    }
    const x = decks('x');
    const y = decks('y');
    const combined = exportLibrary({ ...x, ...y }, { exportedAt: 'now', appVersion: 'test' });
    expect(combined).toMatchObject({ ok: false, diagnostic: { code: 'export-too-large' } });
    const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
    const ids = ['X', 'Y'];
    const client = createLibraryClient({ memoryOnly, clientId: 'writer',
      createChangeId: () => ids.shift()!,
      store: { ...createMemoryStore(), async commit() { throw new Error('local write'); } } });
    const blank = await client.open(null);
    const first = client.save(blank, x, blank.selection);
    const second = client.save(blank, y, blank.selection);
    await expect(first).rejects.toBeInstanceOf(LocalStorageFailure);
    await expect(second).rejects.toBeInstanceOf(LocalStorageFailure);
    await restoreFrozen(memoryOnly, null, {}, x, y);
  }, 30_000);
