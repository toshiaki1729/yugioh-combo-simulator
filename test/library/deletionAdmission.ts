import { expect, it } from 'vitest';
import {
  addLibraryRoute, createLibraryClient, createMemoryStore, deleteLibraryRoute, encodeLibrary,
  importLibraryRecords, readLibrary, readRecordKey, recordKey, renameLibraryItem,
  updateLibraryWarnings, type LibraryRecords, type LibraryRemote,
} from '../../src/library';
import { getScope } from '../../src/library/records';
import {
  commitBareProcedure, commitBookAction, deleteBookBranch, startBookFork,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, scene, spellTrap } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { missingCard } from './missingRecovery';
import { roundTrip } from './roundTrip';
import { checkExport, makeRecords } from './syncScene';

const route = { kind: 'route', id: 'route' } as const;
const deck = { kind: 'deck', id: 'small' } as const;
const sibling = { kind: 'route', id: 'sibling' } as const;
const routeKey = recordKey('route', route.id);
const deckKey = recordKey('deck', deck.id);

type Connect = (owner: string) => {
  remote: Required<LibraryRemote>;
  removeCard: (raw: string) => Promise<void>;
};

function prepareClient(connect: Connect) {
  const owner = crypto.randomUUID();
  const { remote, removeCard } = connect(owner);
  const store = createMemoryStore();
  const submitted: string[] = [];
  let failRead = false;
  let sequence = 0;
  const client = createLibraryClient({
    store, clientId: 'local', createChangeId: () => `edit-${++sequence}`,
    remote: {
      read: async uid => failRead ? { kind: 'failed', code: 'offline' } : remote.read(uid),
      isAcknowledged: remote.isAcknowledged.bind(remote),
      async publish(uid, change) {
        submitted.push(change.id);
        return remote.publish(uid, change);
      },
    },
  });
  async function seed(records: LibraryRecords) {
    await client.open(owner);
    const empty = await client.consent(true);
    await client.save(empty, records, empty.selection);
    await client.whenIdle();
    expect((await store.readShared(owner)).pending).toEqual([]);
    return client.consent(false);
  }
  return { owner, client, store, remote, removeCard, submitted, seed,
    setOffline(value: boolean) { failRead = value; } };
}

export function addSibling(records: LibraryRecords) {
  const library = readLibrary(records);
  const both = valueOf(addLibraryRoute(library, { ...library.routes[0], id: sibling.id }));
  return valueOf(encodeLibrary(both));
}

function deleteChildBranch() {
  const session = scene();
  const { catalog, opening, getCard } = session;
  const summoned = valueOf(commitBookAction(fromSession(session), current =>
    commitBareProcedure(current, {
      kind: 'normal', materials: [], card: opening.hand[0].card.instanceId, destination: monster(0),
    })));
  const fork = valueOf(startBookFork(summoned.book, summoned.ref.id, {
    kind: 'window', nodeId: summoned.session.nodes[0].executable.id,
    windowId: summoned.session.state.window!.id,
  }, catalog, getCard));
  const child = valueOf(commitBookAction(fork, current => commitBareProcedure(current, {
    kind: 'spellTrapSet', card: opening.hand[2].card.instanceId, destination: spellTrap(0),
  })));
  const deleted = valueOf(deleteBookBranch(child.book, child.ref.id));
  return {
    before: roundTrip(child.book, catalog).records,
    after: roundTrip(deleted, catalog).records,
  };
}

export function testDeletionAdmission(connect: Connect) {
  it.each([sibling, deck])(
    'R4 #1: declined consent protects an imported $kind edit and its dependencies until recovery',
    async item => {
      const { owner, store, client, submitted, setOffline } = prepareClient(connect);
      await client.open(owner);
      const empty = await client.consent(false);
      const library = readLibrary(addSibling(makeRecords().records));
      const assigned = updateLibraryWarnings(library, {
        environments: library.environments,
        decks: { small: { ...library.decks[0].warnings, environmentId: 'environment' } },
      });
      const incoming = valueOf(encodeLibrary(assigned));
      const imported = valueOf(importLibraryRecords(empty.records, incoming));
      const first = await client.save(empty, imported, empty.selection);
      const renamed = valueOf(renameLibraryItem(readLibrary(first.records), item, 'renamed'));
      const second = await client.save(first, valueOf(encodeLibrary(renamed)), first.selection);
      const broken = { ...second.records, [missingCard]: ' {' };
      const selected = { deckId: 'small', routeId: sibling.id, branchId: null };
      const third = await client.save(second, broken, selected);
      const working = readLibrary(third.records);
      expect(working.lockedRoutes?.has(route.id)).toBe(true);
      expect(working.lockedRoutes?.has(sibling.id)).toBe(false);
      expect(working.decks[0].warnings.environmentId).toBe('environment');
      expect(working.environments[0].id).toBe('environment');
      const remaining = valueOf(encodeLibrary(deleteLibraryRoute(working, route.id)));
      const refused = await client.save(third, remaining, empty.selection);
      expect(refused.refusal?.code).toBe('deletion-pending');
      expect(refused.refusal?.path).toContain('edit-1');
      expect(refused.refusal?.path).toContain('edit-3');
      await client.retry();
      expect(await store.readShared(owner)).toEqual(third);
      expect(await client.listConflicts()).toEqual([]);
      checkExport(refused, broken);
      setOffline(true);
      expect(await client.loadWinner()).toMatchObject({ kind: 'failed', code: 'offline' });
      expect(await store.readShared(owner)).toEqual(third);
      expect(await client.listConflicts()).toEqual([]);
      setOffline(false);
      const recovered = await client.loadWinner();
      if (recovered.kind !== 'loaded') throw Error(recovered.code);
      expect(recovered.archivedChangeIds).toEqual(['edit-1', 'edit-2', 'edit-3']);
      client.close();
      const reopened = await client.open(owner);
      expect(reopened).toMatchObject({ pending: [], consent: false });
      expect(reopened.records).toEqual({});
      const copies = await client.listConflicts();
      [imported, second.records, broken].forEach((records, index) =>
        checkExport({ ...reopened, records: copies[index].records }, records));
      await client.retry();
      expect(submitted).toEqual([]);
    });

  it.each([route, deck])(
    'R4 #5: archives a branch deletion before reconfirming the full damaged $kind membership',
    async item => {
      const { owner, store, client, remote, removeCard, seed, submitted } = prepareClient(connect);
      const { before, after } = deleteChildBranch();
      const initial = await seed(before);
      const pending = await client.save(initial, after, initial.selection);
      const removed = pending.pending[0].entries.filter(entry => entry.value === null);
      expect(removed.map(entry => readRecordKey(entry.key)?.kind).sort())
        .toEqual(['branch', 'node', 'node']);
      const result = await client.saveWithOutcome(pending, after, pending.selection, item);
      expect(result.isConflict).toBe(false);
      expect(result.snapshot.refusal).toMatchObject({
        code: 'deletion-pending', path: ['pending', 'edit-2'],
      });
      expect(await store.readShared(owner)).toEqual(pending);
      expect(await client.listConflicts()).toEqual([]);
      await removeCard(before[missingCard]);
      const recovered = await client.loadWinner();
      if (recovered.kind !== 'loaded') throw Error(recovered.code);
      const downloaded = recovered.snapshot;
      expect(downloaded.missing).toEqual([missingCard]);
      expect(downloaded.pending).toEqual([]);
      expect(recovered.archivedChangeIds).toEqual(['edit-2']);
      const accepted = await client.save(downloaded, downloaded.records, downloaded.selection, item);
      const keys = Object.keys(before).filter(key => item === deck || getScope(key) === routeKey);
      expect(accepted.pending[0].entries).toHaveLength(keys.length);
      for (const key of keys) {
        expect(accepted.pending[0].entries).toContainEqual({ key, value: null, baseRevision: 'edit-1' });
      }
      await client.consent(true);
      await client.whenIdle();
      expect(submitted).toEqual(['edit-1', 'edit-4']);
      const published = await remote.read(owner);
      if (published.kind !== 'loaded') throw Error(published.code);
      expect(published.image.missing).toEqual([]);
      expect(published.image.records).toEqual(accepted.records);
      expect((await client.open(owner)).pending).toEqual([]);
      const [copy] = await client.listConflicts();
      checkExport({ ...accepted, records: copy.records }, after);
    });

  it.each(['create', 'rename'])(
    'publishes an independent sibling %s and deletes only the confirmed route',
    async operation => {
      const { owner, client, seed, remote, submitted } = prepareClient(connect);
      const original = valueOf(encodeLibrary(readLibrary(makeRecords().records)));
      const both = addSibling(original);
      const initial = await seed(operation === 'create' ? original : both);
      const next = operation === 'create' ? both : valueOf(encodeLibrary(
        valueOf(renameLibraryItem(readLibrary(both), sibling, 'renamed'))));
      const queued = await client.save(initial, next, initial.selection);
      if (operation === 'create') expect(queued.pending[0].guards).toEqual([deckKey]);
      const saved = await client.save(queued, next, queued.selection, route);
      expect(saved.refusal).toBeUndefined();
      const expected = Object.fromEntries(Object.entries(next).filter(([key]) =>
        getScope(key) !== routeKey));
      checkExport(saved, expected);
      await client.consent(true);
      await client.whenIdle();
      expect(submitted).toEqual(['edit-1', 'edit-2', 'edit-3']);
      expect((await client.open(owner)).pending).toEqual([]);
      const published = await remote.read(owner);
      if (published.kind !== 'loaded') throw Error(published.code);
      expect(published.image.records).toEqual(expected);
      expect(readLibrary(published.image.records).problems).toEqual([]);
    });

  it.each(['before', 'after'])(
    'R5 #3: deletes an environment confirmed %s another tab queues an unchanged deck guard',
    async timing => {
      const { owner, client, store, seed, remote, submitted } = prepareClient(connect);
      const original = readLibrary(makeRecords().records);
      const assigned = updateLibraryWarnings(original, {
        environments: original.environments,
        decks: { small: { ...original.decks[0].warnings, environmentId: 'environment' } },
      });
      const initial = await seed(valueOf(encodeLibrary(assigned)));
      const both = addSibling(initial.records);
      const queued = await store.commit(owner, 'other', initial, both, initial.selection, 'open');
      expect(queued.pending[0].guards).toEqual([deckKey]);
      expect(queued.records[deckKey]).toBe(initial.records[deckKey]);
      const confirmed = timing === 'before' ? initial : await client.open(owner);
      const withoutEnvironment = updateLibraryWarnings(readLibrary(confirmed.records), {
        environments: [],
        decks: { small: { ...assigned.decks[0].warnings, environmentId: null } },
      });
      const records = valueOf(encodeLibrary(withoutEnvironment));
      const accepted = await client.save(confirmed, records, confirmed.selection);
      expect(accepted.refusal).toBeUndefined();
      expect(accepted.pending.map(row => row.id)).toEqual(['open', 'edit-2']);
      const environmentKey = recordKey('environment', 'environment');
      expect(accepted.pending[1].entries).toHaveLength(2);
      expect(accepted.pending[1].entries).toEqual(expect.arrayContaining([
        { key: deckKey, value: records[deckKey], baseRevision: 'open' },
        { key: environmentKey, value: null, baseRevision: 'edit-1' },
      ]));
      const expected = { ...both, [deckKey]: records[deckKey] };
      delete expected[environmentKey];
      checkExport(accepted, expected);
      await client.consent(true);
      await client.whenIdle();
      expect(submitted).toEqual(['edit-1', 'open', 'edit-2']);
      expect((await store.readShared(owner)).pending).toEqual([]);
      const published = await remote.read(owner);
      if (published.kind !== 'loaded') throw Error(published.code);
      expect(published.image.records).toEqual(expected);
      expect(readLibrary(published.image.records).problems).toEqual([]);
    });

  it('refuses a deletion while a referenced environment edit awaits its receipt', async () => {
    const { owner, store, seed, remote } = prepareClient(connect);
    const original = readLibrary(makeRecords().records);
    const assigned = updateLibraryWarnings(original, {
      environments: original.environments,
      decks: { small: { ...original.decks[0].warnings, environmentId: 'environment' } },
    });
    const records = valueOf(encodeLibrary(assigned));
    await seed(records);
    let reportAccepted!: () => void;
    const accepted = new Promise<void>(resolve => { reportAccepted = resolve; });
    let deliverReceipt!: () => void;
    const receipt = new Promise<void>(resolve => { deliverReceipt = resolve; });
    const editor = createLibraryClient({
      store, clientId: 'environment', createChangeId: () => 'rename',
      remote: {
        async publish(uid, change) {
          const result = await remote.publish(uid, change);
          reportAccepted();
          await receipt;
          return result;
        },
      },
    });
    await editor.open(owner);
    const ready = await editor.consent(true);
    const key = recordKey('environment', 'environment');
    const updated = { ...records, [key]: makeRecords().edit('environment', 'renamed')[key] };
    await editor.save(ready, updated, ready.selection);
    await accepted;
    try {
      const active = await store.read(owner, 'delete');
      expect(await remote.isAcknowledged(owner, 'rename')).toBe(true);
      const refused = await store.commit(owner, 'delete', active, updated, active.selection, 'delete', route);
      expect(refused.refusal).toMatchObject({ code: 'deletion-pending', path: ['pending', 'rename'] });
      expect(await store.readShared(owner)).toEqual(active);
      expect(await store.listConflicts(owner)).toEqual([]);
    } finally {
      deliverReceipt();
      await editor.whenIdle();
    }
    const settled = await store.readShared(owner);
    expect(settled.pending).toEqual([]);
    const next = await store.commit(owner, 'delete', settled, updated, settled.selection, 'retry', route);
    expect(next.refusal).toBeUndefined();
    expect(next.records[key]).toBe(updated[key]);
  });
}
