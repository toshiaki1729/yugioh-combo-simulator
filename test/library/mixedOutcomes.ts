import { expect, it } from 'vitest';
import { createDeckDraft } from '../../src/deck';
import {
  createLibraryClient, createLibraryDeck, createMemoryStore, encodeLibrary, readLibrary,
  recordKey, renameLibraryItem, updateLibraryWarnings,
  type LibraryRemote, type SaveStatus,
} from '../../src/library';
import { canRetrySave } from '../../src/library/saveStatus';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from './adoptionScene';
import { checkExport, makeRecords } from './syncScene';

type Connect = (owner: string) => {
  service: Required<LibraryRemote>;
  damage: (key: string, payload: string) => Promise<void>;
};

const deck = recordKey('deck', 'D');
const second = recordKey('deck', 'D2');
const environment = recordKey('environment', 'E');

function makeAssignments() {
  const first = valueOf(createLibraryDeck(readLibrary({}), createDeckDraft('D'), '元の名前'));
  const both = valueOf(createLibraryDeck(first, createDeckDraft('D2'), '別のデッキ'));
  const setting = { ...first.decks[0].warnings, environmentId: 'E' };
  const assigned = updateLibraryWarnings(both, {
    environments: [{ id: 'E', name: '環境', cardIds: [], revision: 1 }],
    decks: { D: setting },
  });
  const updated = updateLibraryWarnings(assigned, {
    environments: assigned.environments, decks: { D2: setting },
  });
  const renamed = valueOf(renameLibraryItem(both, { kind: 'deck', id: 'D' }, '控えの名前'));
  return {
    initial: valueOf(encodeLibrary(both)),
    withEnvironment: valueOf(encodeLibrary(assigned)),
    independent: valueOf(encodeLibrary(updated)),
    loss: valueOf(encodeLibrary(renamed)),
  };
}

// A の控えには環境 E がない。B の D2→E は共有区画にある E を使えば送信できる。
export async function prepareMixedAssignment(owner: string, service: Required<LibraryRemote>) {
  const store = createMemoryStore();
  const submitted: string[] = [];
  const statuses: SaveStatus[] = [];
  let offline = false;
  const remote: Required<LibraryRemote> = {
    read: service.read.bind(service),
    isAcknowledged: service.isAcknowledged.bind(service),
    async publish(user, change) {
      submitted.push(change.id);
      if (offline) return { kind: 'failed', code: 'offline' };
      return service.publish(user, change);
    },
  };
  const client = createLibraryClient({ store, remote, clientId: 'A', createChangeId: () => 'rename',
    onStatus: status => statuses.push(status) });
  let number = 0;
  const other = createLibraryClient({ store, remote, clientId: 'B',
    createChangeId: () => `assignment-${++number}` });
  const { initial, withEnvironment, independent, loss } = makeAssignments();
  const selection = { deckId: 'D', routeId: null, branchId: null };
  await other.open(owner);
  await other.save(await other.consent(true), initial, selection);
  await other.whenIdle();
  const base = await client.open(owner);
  await other.save(base, withEnvironment, selection);
  await other.whenIdle();
  const current = await store.readShared(owner);
  expect(current.pending).toEqual([]);
  offline = true;
  await other.save(current, independent, selection);
  await other.whenIdle();
  other.close();
  offline = false;
  const shared = await store.readShared(owner);
  expect(shared.pending.map(change => change.error)).toEqual(['offline']);
  expect(shared.pending[0].entries.map(row => row.key)).toEqual([second]);
  expect(shared.pending[0].dependencies).toEqual([
    { key: environment, baseRevision: 'assignment-2' },
  ]);
  checkExport(shared, independent);

  statuses.length = 0;
  const visible = await client.save(base, loss, selection);
  await client.whenIdle();
  expect(visible.isLocalConflict).toBe(true);
  checkExport(visible, loss);
  expect(submitted).toEqual(['assignment-1', 'assignment-2', 'assignment-3']);
  return { store, remote, client, statuses, submitted, loss, independent, visible };
}

export function testMixedOutcomes(connect: Connect) {
  it('review 5 #2 C54: a conflict view without E can retry the shared D2→E assignment',
    async () => {
      const owner = crypto.randomUUID();
      const { service } = connect(owner);
      const { client, statuses, submitted, loss, independent, visible } =
        await prepareMixedAssignment(owner, service);
      const conflict = { kind: 'conflict', keys: [deck] };
      for (const reopen of [false, true]) {
        const current = reopen ? await client.open(owner) : visible;
        checkExport(current, loss);
        expect(current.records[environment]).toBeUndefined();
        expect(readLibrary(current.records).problems).toEqual([]);
        expect(statuses.at(-1)).toEqual({ ...conflict, retry: 'offline' });
        expect(canRetrySave(statuses.at(-1)!)).toBe(true);
        expect(await client.listPendingChanges()).toMatchObject([
          { id: 'assignment-3', outcome: 'uncertain', awaitingReceipt: true },
        ]);
        expect(await client.listConflicts()).toMatchObject([
          { id: 'rename', outcome: 'unsubmitted', awaitingReceipt: false },
        ]);
      }
      await client.retry();
      expect(submitted).toEqual(['assignment-1', 'assignment-2', 'assignment-3', 'assignment-3']);
      expect(statuses.at(-1)).toEqual(conflict);
      expect(statuses).not.toContainEqual({ kind: 'saved' });
      expect(canRetrySave(statuses.at(-1)!)).toBe(false);
      checkExport(await client.open(owner), loss);
      expect(statuses.at(-1)).toEqual(conflict);
      expect(await client.listPendingChanges()).toEqual([]);
      expect(await service.isAcknowledged(owner, 'assignment-3')).toBe(true);
      expect(await service.isAcknowledged(owner, 'rename')).toBe(false);
      const fresh = await service.read(owner);
      if (fresh.kind !== 'loaded') throw new Error(fresh.code);
      expect(fresh.image.records).toEqual(independent);
    });

  it.each([false, true])(
    'review 5 #5: delayed damage refusal is definitive on the originating tab (discard %s)',
    async discard => {
      const owner = crypto.randomUUID();
      const { service, damage } = connect(owner);
      const { records, edit } = makeRecords();
      const store = createMemoryStore();
      const blank = await store.consent(owner, 'A', true);
      const seed = await store.commit(owner, 'A', blank, records, blank.selection, 'seed');
      expect((await service.publish(owner, seed.pending[0])).kind).toBe('acknowledged');
      await store.settle(owner, 'A', 'seed', 'saved');
      const card = recordKey('card', 'route', '90001');
      await damage(card, records[card]);
      const submitted: string[] = [];
      const statuses: SaveStatus[] = [];
      const started = createGate();
      const release = createGate();
      const remote: LibraryRemote = {
        read: service.read.bind(service),
        isAcknowledged: service.isAcknowledged.bind(service),
        async publish(user, change) {
          submitted.push(change.id);
          started.release();
          await release.paused;
          return service.publish(user, change);
        },
      };
      const writer = createLibraryClient({ store, remote, clientId: 'A', createChangeId: () => 'X',
        onStatus: status => statuses.push(status) });
      const other = createLibraryClient({ store, remote, clientId: 'B',
        createChangeId: () => 'Y' });
      const local = edit('route', '未保存');
      const base = await writer.open(owner);
      const display = await writer.save(base, local, base.selection);
      await started.paused;
      await other.open(owner);
      const recovery = await other.loadWinner();
      if (recovery.kind !== 'loaded') throw new Error(recovery.code);
      expect(recovery.copies).toMatchObject([{ id: 'X', outcome: 'uncertain' }]);
      if (discard) await other.removeConflict('X');
      release.release();
      await writer.whenIdle();
      for (let check = 0; check < 2; check++) {
        if (check) await writer.retry();
        checkExport(display, local);
        expect(statuses.at(-1)).toMatchObject({ kind: 'unsaved', code: 'damaged' });
        expect(canRetrySave(statuses.at(-1)!)).toBe(false);
        expect(submitted).toEqual(['X']);
        expect(await service.isAcknowledged(owner, 'X')).toBe(false);
        const refreshed = await other.refreshReceipts();
        if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
        expect(refreshed.snapshot.unresolvedIds ?? []).toEqual([]);
        expect(refreshed.snapshot.pending).toEqual([]);
        expect(refreshed.copies).toMatchObject(discard ? [] : [
          { id: 'X', outcome: 'rejected', awaitingReceipt: false },
        ]);
        if (!discard) checkExport({ ...display, records: refreshed.copies[0].records }, local);
      }
    });
}
