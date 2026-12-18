import { expect, it } from 'vitest';
import {
  addLibraryRoute, advanceStoreSnapshot, createLibraryClient, createMemoryStore, encodeLibrary,
  readLibrary, recordKey, removeLibraryItem, renameLibraryItem, updateLibraryWarnings,
  type LibraryRecords, type LibraryRemote, type LibraryStore, type PublishResult, type SaveStatus,
  type StoreSnapshot,
} from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { testRecoveryExports } from './recoveryExports';
import { checkExport, makeRecords } from './syncScene';

const environment = recordKey('environment', 'environment');
const deck = recordKey('deck', 'small');

function prepareChange(base: StoreSnapshot, records: LibraryRecords, id: string) {
  const snapshot = advanceStoreSnapshot(base, records, base.selection, id);
  expect(snapshot.pending).toHaveLength(1);
  return { records, change: snapshot.pending[0] };
}

// 環境の再エンコードでプロパティ順が変わると、逆参照を検査しなくても競合してしまう。
function assignEnvironment(records: LibraryRecords) {
  const library = readLibrary(records);
  const updated = updateLibraryWarnings(library, {
    environments: library.environments,
    decks: { small: { ...library.decks[0].warnings, environmentId: 'environment' } },
  });
  return { ...records, [deck]: valueOf(encodeLibrary(updated))[deck] };
}

export function getEnvironmentRace(base: StoreSnapshot) {
  const assigned = assignEnvironment(base.records);
  const removed = { ...base.records };
  delete removed[environment];
  const assignment = prepareChange(base, assigned, 'assign');
  const deletion = prepareChange(base, removed, 'delete');
  expect(readLibrary(assigned).decks[0].warnings.environmentId).toBe('environment');
  expect(assignment.change.entries.map(row => row.key)).toEqual([deck]);
  expect(assignment.change.dependencies).toEqual([
    { key: environment, baseRevision: base.revisions[environment] },
  ]);
  expect(deletion.change.entries.map(row => row.key)).toEqual([environment]);
  return { assignment, deletion };
}

function getDeckRace(base: StoreSnapshot) {
  const library = readLibrary(base.records);
  const addition = valueOf(addLibraryRoute(library, { ...library.routes[0], id: 'added' }));
  const removal = valueOf(removeLibraryItem(library, { kind: 'deck', id: 'small' }, true));
  const assigned = { ...valueOf(encodeLibrary(addition)), [environment]: base.records[environment] };
  const removed = { ...valueOf(encodeLibrary(removal)), [environment]: base.records[environment] };
  const assignment = prepareChange(base, assigned, 'create');
  const deletion = prepareChange(base, removed, 'delete');
  expect(readLibrary(assigned).routes.map(row => row.id)).toContain('added');
  expect(assignment.change.guards).toEqual([deck]);
  expect(readLibrary(removed).decks).toEqual([]);
  return { assignment, deletion };
}

type Service = Required<LibraryRemote>;
type Connect = (owner: string) => {
  remote: Service;
  stage: (afterStage: () => Promise<void>) => LibraryRemote;
};

const orderings = (['environment', 'deck'] as const).flatMap(parent =>
  (['assignment', 'deletion'] as const).map(winner => ({ parent, winner })));

async function seedLibrary(connect: Connect, records: LibraryRecords) {
  const owner = crypto.randomUUID();
  const { remote, stage } = connect(owner);
  const store = createMemoryStore();
  const blank = await store.read(owner, 'local');
  const seed = await store.commit(owner, 'local', blank, records, blank.selection, 'initial');
  expect((await remote.publish(owner, seed.pending[0])).kind).toBe('acknowledged');
  const base = await store.settle(owner, 'local', 'initial', 'saved');
  return { owner, remote, stage, store, base };
}

async function prepareRace(connect: Connect, { parent, winner }: typeof orderings[number]) {
  const { records, edit } = makeRecords();
  const seeded = await seedLibrary(connect, records);
  const { base } = seeded;
  const race = parent === 'environment' ? getEnvironmentRace(base) : getDeckRace(base);
  const loser = winner === 'assignment' ? race.deletion : race.assignment;
  function editSeparate(name: string) {
    // デッキの割り当てが送信待ちだと、そのルートも送信を待つ。別の環境なら独立に競合する。
    if (parent === 'environment' && winner === 'assignment') {
      const key = recordKey('route', 'route');
      return { [key]: edit('route', name)[key] };
    }
    const row = { id: 'another', name, revision: 1, cardIds: [] };
    return valueOf(encodeLibrary({ environments: [row], decks: [], routes: [] }));
  }
  return { ...seeded, editSeparate, winner: race[winner], loser };
}

function createOfflineWriter(remote: Service, store: LibraryStore, clientId = 'local') {
  const submitted: string[] = [];
  const statuses: SaveStatus[] = [];
  let number = 0;
  const client = createLibraryClient({
    store, clientId, createChangeId: () => `${clientId}-${++number}`,
    onStatus: status => statuses.push(status),
    remote: {
      read: remote.read.bind(remote),
      isAcknowledged: remote.isAcknowledged.bind(remote),
      async publish(uid, change) {
        submitted.push(change.id);
        if (change.id === 'local-1') return { kind: 'failed', code: 'offline' };
        return remote.publish(uid, change);
      },
    },
  });
  return { client, submitted, statuses };
}

async function checkRecovery({ owner, remote, store }: Awaited<ReturnType<typeof seedLibrary>>,
  { client, submitted }: ReturnType<typeof createOfflineWriter>, copies: LibraryRecords[],
  otherTab = false) {
  const published = await remote.read(owner);
  if (published.kind === 'failed') throw Error(published.code);
  const other = createOfflineWriter(remote, store, 'other');
  await other.client.open(owner);
  const result = await (otherTab ? other.client : client).loadWinner();
  if (result.kind === 'failed') throw Error(result.code);
  client.close();
  other.client.close();
  const reopened = await client.open(owner);
  const recovered = await other.client.open(owner);
  for (const snapshot of [reopened, recovered, result.snapshot, await store.readShared(owner)]) {
    checkExport(snapshot, published.image.records);
    expect(snapshot.records).toEqual(published.image.records);
    expect(snapshot.pending).toEqual([]);
    expect(snapshot.conflict).toBe(false);
    expect(snapshot.revisions).toEqual(published.image.revisions);
    expect(snapshot.missing).toEqual(published.image.missing);
    expect(readLibrary(snapshot.records).problems).toEqual([]);
  }
  expect(result.archivedChangeIds).toEqual(['local-1']);
  await client.retry();
  await other.client.retry();
  expect(other.submitted).toEqual([]);
  expect(submitted).toEqual(copies.map((_, index) => `local-${index + 1}`));
  const losses = await client.listConflicts();
  expect(losses.map(copy => copy.id)).toEqual(submitted);
  expect(result.copies).toEqual(losses);
  expect(await other.client.listConflicts()).toEqual(losses);
  copies.forEach((expected, index) =>
    checkExport({ ...reopened, records: losses[index].records }, expected));
  return losses;
}

const fields = ['environment', 'deck', 'route'] as const;
const renames = fields.flatMap(local =>
  fields.filter(remote => remote !== local).map(remote => ({ local, remote })));

function rename(base: StoreSnapshot, kind: typeof fields[number], name: string) {
  const library = readLibrary(base.records);
  const id = kind === 'deck' ? 'small' : kind;
  const key = recordKey(kind, id);
  const environments = library.environments.map(row => ({ ...row, name, revision: row.revision + 1 }));
  const updated = kind === 'environment' ? { ...library, environments }
    : valueOf(renameLibraryItem(library, { kind, id }, name));
  const records = { ...base.records, [key]: valueOf(encodeLibrary(updated))[key] };
  const result = prepareChange(base, records, name);
  expect(result.change.entries.map(row => row.key)).toEqual([key]);
  expect(result.change.dependencies).toBeUndefined();
  return result;
}

export function testParentOrder(connect: Connect) {
  testRecoveryExports(connect);

  it.each(orderings)('C51: rejects a staged loser when $parent $winner publishes first',
    async ordering => {
      const { owner, remote, stage, winner, loser } = await prepareRace(connect, ordering);
      const results: PublishResult[] = [];
      const writer = stage(async () => {
        results.push(await remote.publish(owner, winner.change));
      });
      const rejected = await writer.publish(owner, loser.change);
      expect(results).toEqual([{ kind: 'acknowledged', changeId: winner.change.id }]);
      expect(rejected).toEqual({ kind: 'conflict' });
      expect(await remote.isAcknowledged(owner, loser.change.id)).toBe(false);
      const fresh = await remote.read(owner);
      if (fresh.kind === 'failed') throw Error(fresh.code);
      expect(fresh.image.records).toEqual(winner.records);
      expect(readLibrary(fresh.image.records).problems).toEqual([]);
    });

  for (const hasConflict of [false, true]) {
    const recoveries = orderings.flatMap(order =>
      [false, true].map(otherTab => ({ ...order, otherTab })));
    it.each(recoveries)(
      `C51: loads $parent $winner over the offline loser (other tab $otherTab, separate conflict ${hasConflict})`,
      async ordering => {
        const race = await prepareRace(connect, ordering);
        const { owner, remote, store, base, editSeparate, winner, loser } = race;
        const writer = createOfflineWriter(remote, store);
        const { client, statuses } = writer;
        await client.open(owner);
        const initial = await client.consent(true);
        const queued = await client.save(initial, loser.records, initial.selection);
        await client.whenIdle();
        expect((await store.readShared(owner)).pending[0].error).toBe('offline');
        expect((await remote.publish(owner, winner.change)).kind).toBe('acknowledged');
        const copies = [loser.records];
        if (hasConflict) {
          const local = { ...loser.records, ...editSeparate('local') };
          const competing = prepareChange(base, { ...base.records, ...editSeparate('winner') },
            'separate');
          expect((await remote.publish(owner, competing.change)).kind).toBe('acknowledged');
          await client.save(queued, local, queued.selection);
          await client.whenIdle();
          expect(statuses.at(-1)).toMatchObject({ kind: 'conflict', retry: 'offline' });
          copies.push(local);
        }
        const archived = await checkRecovery(race, writer, copies, ordering.otherTab);
        if (ordering.parent === 'environment' && ordering.winner === 'assignment') {
          const current = await client.open(owner);
          const next = rename(current, 'deck', 'after');
          expect(next.change.entries[0].baseRevision).toBe(winner.change.id);
          await client.save(current, next.records, current.selection);
          await client.whenIdle();
          const published = await remote.read(owner);
          if (published.kind === 'failed') throw Error(published.code);
          expect(published.image.records).toEqual(next.records);
          expect(published.image.revisions[deck]).toBe(hasConflict ? 'local-3' : 'local-2');
          expect(await client.listConflicts()).toEqual(archived);
          checkExport(await store.read(owner, 'other'), next.records);
        }
      });
  }

  it.each(renames)('copies the offline $local rename when its related $remote was renamed',
    async ordering => {
      const seeded = await seedLibrary(connect, assignEnvironment(makeRecords().records));
      const { owner, remote, store, base } = seeded;
      const writer = createOfflineWriter(remote, store);
      const { client, statuses } = writer;
      await client.open(owner);
      const initial = await client.consent(true);
      const local = rename(base, ordering.local, 'local');
      const winner = rename(base, ordering.remote, 'winner');
      await client.save(initial, local.records, initial.selection);
      await client.whenIdle();
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
      expect((await remote.publish(owner, winner.change)).kind).toBe('acknowledged');
      await checkRecovery(seeded, writer, [local.records]);
    });
}
