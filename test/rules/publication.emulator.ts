import { isDeepStrictEqual } from 'node:util';
import { collection, deleteDoc, getDocs, updateDoc } from 'firebase/firestore/lite';
import { expect, it, vi } from 'vitest';
import {
  advanceStoreSnapshot, createLibraryClient, createMemoryStore, deleteLibraryRoute,
  encodeLibrary, openSavedBranch, readLibrary, readRecordKey, recordKey, renameLibraryItem,
  type LibraryRecords, type StoreSnapshot,
} from '../../src/library';
import { BASELINE_BRANCH_ID, commitBareProcedure, commitBookAction } from '../../src/moves';
import * as payloads from '../../src/storage/firebasePayloads';
import { valueOf } from '../core/helpers/branchRoute';
import { roundTrip } from '../library/roundTrip';
import { checkExport, makeRecords } from '../library/syncScene';
import { getEnvironmentRace } from '../library/parentOrder';
import { db, monster, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { makeDevice } from './device';

function change(base: StoreSnapshot, records: LibraryRecords, id: string) {
  const result = advanceStoreSnapshot(base, records, base.selection, id);
  expect(result.refusal).toBeUndefined();
  return result.pending.at(-1)!;
}

function append(slot: number) {
  const editor = valueOf(commitBookAction(fromSession(scene()), session =>
    commitBareProcedure(session, { kind: 'normal', materials: [],
      card: session.opening.hand[0].card.instanceId, destination: monster(slot) })));
  return { ...roundTrip(editor.book, editor.session.catalog), state: editor.session.state };
}

async function seed(owner: string, records: LibraryRecords) {
  const store = createMemoryStore();
  const device = makeDevice(owner);
  const blank = await store.read(owner, 'local');
  const initial = await store.commit(owner, 'local', blank, records, blank.selection, 'initial');
  expect(await device.remote.publish(owner, initial.pending[0]))
    .toEqual({ kind: 'acknowledged', changeId: 'initial' });
  const base = await store.settle(owner, 'local', 'initial', 'saved');
  return { ...device, base, store };
}

function holdStaging(owner: string) {
  let release!: () => void;
  let arrive!: () => void;
  const staged = new Promise<void>(resolve => { arrive = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  const { remote } = makeDevice(owner, () => {
    arrive();
    return wait;
  });
  return { remote, staged, release };
}

it.each([0, 1])('isolates same-counter appends when staged writer %i wins', async slot => {
  const owner = crypto.randomUUID();
  const { records } = roundTrip(fromSession(scene()).book, scene().catalog);
  const { store, base } = await seed(owner, records);
  const winner = append(slot);
  const loser = append(1 - slot);
  expect(Object.keys(winner.book.nodes)).toEqual(Object.keys(loser.book.nodes));
  const devices = [holdStaging(owner), holdStaging(owner)];
  const client = createLibraryClient({ store, remote: devices[1 - slot].remote,
    clientId: 'local', createChangeId: () => 'loss' });
  await client.open(owner);
  const accepted = await client.consent(true);
  const saveWinner = () => devices[slot].remote.publish(owner, change(base, winner.records, 'win'));
  const saveLoser = () => client.save(accepted, loser.records, accepted.selection);
  const first = slot === 0 ? saveWinner() : saveLoser();
  await devices[0].staged;
  const second = slot === 1 ? saveWinner() : saveLoser();
  await devices[1].staged;
  expect(isDeepStrictEqual((await makeDevice(owner).read()).records, records)).toBe(true);
  devices[slot].release();
  expect(await [first, second][slot]).toEqual({ kind: 'acknowledged', changeId: 'win' });
  devices[1 - slot].release();
  await client.whenIdle();
  const restored = await client.open(owner);
  expect(restored.conflict).toBe(true);
  checkExport(restored, loser.records);
  const downloaded = await makeDevice(owner).read();
  expect(isDeepStrictEqual(downloaded.records, winner.records)).toBe(true);
  const route = readLibrary(downloaded.records).routes[0];
  const replay = valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, db.getCard));
  expect(isDeepStrictEqual(replay.session.state, winner.state)).toBe(true);
});

it.each(['retry', 'competitor'] as const)('leaves the old head on interruption before %s',
  async next => {
    const owner = crypto.randomUUID();
    const { records } = roundTrip(fromSession(scene()).book, scene().catalog);
    const { base, remote } = await seed(owner, records);
    const interrupted = makeDevice(owner, async () => { throw new Error('interrupted'); });
    const first = append(0);
    const attempted = change(base, first.records, 'first');
    expect(await interrupted.remote.publish(owner, attempted))
      .toEqual({ kind: 'failed', code: 'offline', definitive: true });
    expect(isDeepStrictEqual((await makeDevice(owner).read()).records, records)).toBe(true);
    const winner = next === 'retry' ? first : append(1);
    if (next === 'competitor') {
      expect(await remote.publish(owner, change(base, winner.records, 'second')))
        .toEqual({ kind: 'acknowledged', changeId: 'second' });
    }
    const result = await remote.publish(owner, attempted);
    expect(result.kind).toBe(next === 'retry' ? 'acknowledged' : 'conflict');
    expect(isDeepStrictEqual((await makeDevice(owner).read()).records, winner.records)).toBe(true);
  });

it('R5 #4: a failed cleanup after publication preserves the confirmed receipt', async () => {
  const owner = crypto.randomUUID();
  const { records, edit } = makeRecords();
  const { base, remote } = await seed(owner, records);
  const revised = edit('route', 'new title');
  const next = change(base, revised, 'rename');
  const cleanup = vi.spyOn(payloads, 'deletePayloads').mockRejectedValueOnce(new Error('cleanup'));
  try {
    expect(await remote.publish(owner, next)).toEqual({ kind: 'acknowledged', changeId: next.id });
    expect(cleanup).toHaveBeenCalledOnce();
  } finally {
    cleanup.mockRestore();
  }
  const fresh = makeDevice(owner);
  expect(await fresh.remote.isAcknowledged(owner, next.id)).toBe(true);
  expect(isDeepStrictEqual((await fresh.read()).records, revised)).toBe(true);
});

it('checks staged completeness before exposing any part of an import', async () => {
  const owner = crypto.randomUUID();
  const blank = await createMemoryStore().read(owner, 'initial');
  const reader = makeDevice(owner);
  const writer = makeDevice(owner, async () => {
    const staged = await getDocs(collection(reader.database, 'users', owner, 'records'));
    await deleteDoc(staged.docs[0].ref);
  });
  const { records } = append(0);
  const incoming = change(blank, records, 'import');
  expect(await writer.remote.publish(owner, incoming))
    .toEqual({ kind: 'failed', code: 'damaged', definitive: true });
  expect((await reader.read()).records).toEqual({});
  expect(await reader.remote.publish(owner, incoming)).toEqual({ kind: 'acknowledged', changeId: 'import' });
  expect(isDeepStrictEqual((await reader.read()).records, records)).toBe(true);
});

it('publishes a multi-batch import of more than 500 records with one visible head', async () => {
  const owner = crypto.randomUUID();
  const reader = makeDevice(owner);
  const small = readLibrary(append(0).records);
  const routes = Array.from({ length: 40 }, (_, index) => ({
    ...small.routes[0], id: String(index).padStart(1100, '0'),
  }));
  const records = valueOf(encodeLibrary({ ...small, routes }));
  expect(Object.keys(records).length).toBeGreaterThan(500);
  const writer = makeDevice(owner, async () => {
    expect((await reader.read()).records).toEqual({});
  });
  const empty = await createMemoryStore().read(owner, 'empty');
  const incoming = change(empty, records, 'large');
  expect(await writer.remote.publish(owner, incoming)).toEqual({ kind: 'acknowledged', changeId: 'large' });
  const downloaded = await reader.read();
  const pages = await getDocs(collection(reader.database, 'users', owner, 'manifests'));
  expect(pages.size).toBeGreaterThan(1);
  expect(isDeepStrictEqual(downloaded.records, records)).toBe(true);
  expect(readLibrary(downloaded.records).routes).toHaveLength(routes.length);
});

it.each(['assignment', 'deletion'])('prevents orphaned decks when environment %s wins',
  async winner => {
    const owner = crypto.randomUUID();
    const { records } = makeRecords();
    const { base, remote } = await seed(owner, records);
    const { assignment: assigned, deletion: removed } = getEnvironmentRace(base);
    const [accepted, rejected] = winner === 'assignment' ? [assigned, removed] : [removed, assigned];
    const competitor = makeDevice(owner);
    expect(await remote.publish(owner, accepted.change))
      .toEqual({ kind: 'acknowledged', changeId: accepted.change.id });
    expect(await competitor.remote.publish(owner, rejected.change))
      .toEqual({ kind: 'conflict' });
    const downloaded = await makeDevice(owner).read();
    expect(isDeepStrictEqual(downloaded.records, accepted.records)).toBe(true);
    expect(readLibrary(downloaded.records).problems).toEqual([]);
  });

it.each(['rename', 'delete'] as const)('recognises a lost acknowledgement after %s without reverting it',
  async operation => {
    const owner = crypto.randomUUID();
    const { records, edit } = makeRecords();
    const { base, remote, database } = await seed(owner, records);
    const first = change(base, edit('route', 'first'), 'x');
    const neverSent = change(base, edit('route', 'late'), 'late');
    await remote.publish(owner, first);
    const reader = makeDevice(owner);
    const after = await reader.read();
    const next = edit(operation === 'rename' ? 'route' : 'deletion', 'second');
    const second = change({ ...base, ...after }, next, 'y');
    expect(await reader.remote.publish(owner, second)).toEqual({ kind: 'acknowledged', changeId: 'y' });
    expect(await remote.publish(owner, first)).toEqual({ kind: 'acknowledged', changeId: 'x' });
    expect(await remote.publish(owner, neverSent)).toEqual({ kind: 'conflict' });
    const actual = await makeDevice(owner).read();
    expect(actual.revisions[recordKey('route', 'route')]).toBe('y');
    expect(isDeepStrictEqual(actual.records, next)).toBe(true);
    const stored = await getDocs(collection(database, 'users', owner, 'records'));
    expect(stored.size).toBe(Object.keys(next).length);
    const receipts = await getDocs(collection(database, 'users', owner, 'receipts'));
    expect(receipts.docs.map(row => row.id).sort()).toEqual(['initial', 'x', 'y']);
  });

it('acknowledges deletion once and rejects stale appends after removing route documents', async () => {
  const owner = crypto.randomUUID();
  const { records } = append(0);
  const { base, remote, database } = await seed(owner, records);
  const original = readLibrary(records);
  const removed = valueOf(encodeLibrary(deleteLibraryRoute(original, 'route')));
  const deletion = change(base, removed, 'delete');
  const acknowledged = { kind: 'acknowledged', changeId: 'delete' };
  expect(await remote.publish(owner, deletion)).toEqual(acknowledged);
  expect(await remote.publish(owner, deletion)).toEqual(acknowledged);
  expect(await remote.publish(owner, change(base, append(1).records, 'late')))
    .toEqual({ kind: 'conflict' });
  expect(isDeepStrictEqual((await makeDevice(owner).read()).records, removed)).toBe(true);
  const stored = await getDocs(collection(database, 'users', owner, 'records'));
  expect(stored.size).toBe(Object.keys(removed).length);
});

it.each(['route', 'node', 'missing node'] as const)('protects an unreadable remote %s across retry',
  async kind => {
    const owner = crypto.randomUUID();
    const { records } = append(0);
    const { base, database, store } = await seed(owner, records);
    const key = Object.keys(records).find(key =>
      readRecordKey(key)?.kind === (kind === 'route' ? 'route' : 'node'))!;
    const documents = await getDocs(collection(database, 'users', owner, 'records'));
    const target = documents.docs.find(row => row.data().payload === records[key])!;
    if (kind === 'missing node') await deleteDoc(target.ref);
    else await updateDoc(target.ref, { payload: ' {' });
    const reader = makeDevice(owner);
    const library = readLibrary(records);
    const renamed = valueOf(renameLibraryItem(library, { kind: 'route', id: 'route' }, 'new'));
    let number = 0;
    const client = createLibraryClient({ store, clientId: 'local', remote: reader.remote,
      createChangeId: () => `edit-${++number}` });
    await client.open(owner);
    const start = await client.consent(true);
    const edited = await client.save(start, valueOf(encodeLibrary(renamed)), base.selection);
    await client.whenIdle();
    const other = valueOf(renameLibraryItem(renamed, { kind: 'deck', id: 'small' }, 'healthy'));
    const local = valueOf(encodeLibrary(other));
    await client.save(edited, local, base.selection);
    await client.whenIdle();
    client.close();
    await client.open(owner);
    await client.retry();
    const retained = await store.read(owner, 'local');
    expect(retained.pending.map(row => row.id)).toEqual(['edit-1']);
    checkExport(retained, local);
    const fresh = await makeDevice(owner).read();
    expect(fresh.revisions[key]).toBe('initial');
    expect(fresh.revisions[recordKey('route', 'route')]).toBe('initial');
    expect(fresh.revisions[recordKey('deck', 'small')]).toBe('edit-2');
    if (kind === 'missing node') expect(fresh.missing).toContain(key);
    else expect(fresh.records[key]).toBe(' {');
    const recovered = readLibrary(fresh.records);
    expect(recovered.problems.length).toBeGreaterThan(0);
    if (kind !== 'route') expect(recovered.lockedRoutes?.has('route')).toBe(true);
    expect(recovered.decks[0].name).toBe('healthy');
  });

it('keeps consent, queued edits, exports and uploads separate for two emulator accounts', async () => {
  const alice = crypto.randomUUID();
  const bob = crypto.randomUUID();
  const first = makeDevice(alice);
  const second = makeDevice(bob);
  const store = createMemoryStore();
  const { edit } = makeRecords();
  const guest = edit('deck', 'guest');
  const local = edit('deck', 'Alice');
  const other = edit('deck', 'Bob');
  let number = 0;
  function open(device: ReturnType<typeof makeDevice>) {
    return createLibraryClient({ store, remote: device.remote, clientId: 'account',
      createChangeId: () => `account-${++number}` });
  }
  const client = open(first);
  const blank = await client.open(null);
  await client.save(blank, guest, blank.selection);
  const initial = await client.open(alice);
  await client.save(initial, local, initial.selection);
  await client.consent(false);
  await client.retry();
  client.close();
  checkExport(await client.open(null), guest);
  checkExport(await client.open(alice), local);
  expect((await first.read()).records).toEqual({});
  const otherClient = open(second);
  const empty = await otherClient.open(bob);
  expect(empty.records).toEqual({});
  expect(empty.consent).toBe(false);
  await otherClient.save(empty, other, empty.selection);
  await otherClient.consent(true);
  await otherClient.whenIdle();
  expect(isDeepStrictEqual((await second.read()).records, other)).toBe(true);
  expect(await second.remote.read(alice)).toMatchObject({ kind: 'failed', code: 'expired' });
  const resumed = await client.open(alice);
  checkExport(resumed, local);
  expect(await second.remote.publish(alice, resumed.pending[0]))
    .toEqual({ kind: 'failed', code: 'expired', definitive: true });
  expect((await first.read()).records).toEqual({});
  await client.consent(true);
  await client.whenIdle();
  expect(isDeepStrictEqual((await first.read()).records, local)).toBe(true);
  expect(isDeepStrictEqual((await second.read()).records, other)).toBe(true);
  checkExport(await otherClient.open(bob), other);
});
