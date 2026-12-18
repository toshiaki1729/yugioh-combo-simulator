import { expect, it } from 'vitest';
import {
  createLibraryClient, createMemoryStore, readLibrary, recordKey,
  type LibraryRecords, type LibraryRemote, type PendingChange, type SaveStatus,
  type StoreSnapshot,
} from '../../src/library';
import { getEnvironmentRace } from './parentOrder';
import { checkExport, makeRecords } from './syncScene';

const deck = recordKey('deck', 'small');
const environment = recordKey('environment', 'environment');
const route = recordKey('route', 'route');
type Connect = (owner: string) => Required<LibraryRemote>;

async function recoverBeforeReceipt(connect: Connect) {
  const owner = crypto.randomUUID();
  const remote = connect(owner);
  const { records, edit } = makeRecords();
  const store = createMemoryStore();
  const initial = await store.consent(owner, 'A', true);
  const seed = await store.commit(owner, 'A', initial, records, initial.selection, 'initial');
  expect((await remote.publish(owner, seed.pending[0])).kind).toBe('acknowledged');
  await store.settle(owner, 'A', 'initial', 'saved');
  const requests: PendingChange[] = [];
  const statuses: SaveStatus[] = [];
  const client = createLibraryClient({
    clientId: 'A', store, createChangeId: () => 'X', onStatus: status => statuses.push(status),
    remote: {
      read: remote.read.bind(remote),
      isAcknowledged: remote.isAcknowledged.bind(remote),
      async publish(_owner, change) {
        requests.push(change);
        return { kind: 'failed', code: 'offline' };
      },
    },
  });
  const opened = await client.open(owner);
  const renamed = edit('route', 'X');
  await client.save(opened, renamed, opened.selection);
  await client.whenIdle();
  expect(requests.map(row => row.id)).toEqual(['X']);
  const result = await client.loadWinner();
  if (result.kind === 'failed') throw Error(result.code);
  expect(result.copies.map(copy => copy.id)).toEqual(['X']);
  const base = result.snapshot;
  const { assignment, deletion } = getEnvironmentRace(base);
  return { owner, remote, store, client, statuses, base, assignment, deletion,
    replacement: edit('environment', 'B'), local: edit('environment', 'A'), renamed, requests };
}

function checkImage(snapshot: StoreSnapshot, expected: LibraryRecords, isAssigned: boolean) {
  const library = readLibrary(snapshot.records);
  expect(library.problems.map(row => row.code)).toEqual([]);
  expect(library.decks[0].warnings.environmentId).toBe(isAssigned ? 'environment' : null);
  expect(snapshot.parents?.[deck]).toEqual(isAssigned ? [environment] : []);
  expect(snapshot.revisions[deck]).toBe(isAssigned ? 'assign' : 'initial');
  expect(snapshot.revisions[route]).toBe('X');
  checkExport(snapshot, expected);
}

async function deliverReceipt(scene: Awaited<ReturnType<typeof recoverBeforeReceipt>>,
  loss?: 'delete' | 'rename') {
  const { remote, owner, store, client, statuses, requests, assignment, replacement,
    deletion, local, renamed } = scene;
  expect((await remote.publish(owner, requests[0])).kind).toBe('acknowledged');
  const shared = { ...assignment.records, [environment]: replacement[environment],
    [route]: renamed[route] };
  const expected = loss === 'delete' ? { ...deletion.records, [route]: renamed[route] } : { ...shared };
  if (loss === 'rename') expected[environment] = local[environment];
  const refreshed = await client.refreshReceipts();
  if (refreshed.kind === 'failed') throw Error(refreshed.code);
  checkImage(await store.readShared(owner), shared, true);
  checkImage(refreshed.snapshot, expected, loss !== 'delete');
  client.close();
  checkImage(await client.open(owner), expected, loss !== 'delete');
  const status = loss
    ? { kind: 'conflict', keys: [environment], ...(loss === 'rename' && { retry: 'pending' }) }
    : { kind: 'unsaved', code: 'pending' };
  expect(statuses.slice(-2)).toEqual([status, status]);
  const copies = await client.listConflicts();
  expect(copies.map(copy => copy.id)).toEqual(loss ? [loss] : []);
  if (loss) {
    expect(copies[0].awaitingReceipt).toBe(false);
    checkExport({ ...refreshed.snapshot, records: copies[0].records },
      loss === 'delete' ? deletion.records : local);
  }
  expect(requests.map(row => row.id)).toEqual(['X']);
}

export function testLateReferences(connect: Connect) {
  it.each(['before', 'after'])(
    'R4 #6: X arrives after recovery and a new E conflict, B restores E %s rejection',
    async order => {
      const scene = await recoverBeforeReceipt(connect);
      const { remote, owner, store, base, assignment, deletion, replacement } = scene;
      const queued = await store.commit(owner, 'A', base, deletion.records, base.selection, 'delete');
      expect(queued.pending.map(change => change.id)).toEqual(['delete']);
      const restore = () => store.commit(owner, 'B', queued, replacement, queued.selection, 'B');
      if (order === 'before') await restore();
      expect((await remote.publish(owner, assignment.change)).kind).toBe('acknowledged');
      expect((await remote.publish(owner, queued.pending[0])).kind).toBe('conflict');
      await store.settle(owner, 'A', 'delete', 'conflict');
      if (order === 'after') await restore();
      expect((await store.readShared(owner)).revisions[environment]).toBe('B');
      await deliverReceipt(scene, 'delete');
    });

  it('R4 #6: refuses a stale deletion of E after B renames it, then receives X', async () => {
    const scene = await recoverBeforeReceipt(connect);
    const { remote, owner, store, base, assignment, deletion, replacement } = scene;
    await store.commit(owner, 'B', base, replacement, base.selection, 'B');
    const result = await store.commit(owner, 'A', base, deletion.records, base.selection, 'delete');
    expect(result.refusal?.code).toBe('deletion-pending');
    expect((await remote.publish(owner, assignment.change)).kind).toBe('acknowledged');
    await deliverReceipt(scene);
  });

  it('R4 #6: keeps D linked to E on both sides of a local E rename conflict when X arrives', async () => {
    const scene = await recoverBeforeReceipt(connect);
    const { remote, owner, store, base, assignment, local, replacement } = scene;
    await store.commit(owner, 'B', base, replacement, base.selection, 'B');
    const result = await store.commit(owner, 'A', base, local, base.selection, 'rename');
    expect(result.isLocalConflict).toBe(true);
    expect((await remote.publish(owner, assignment.change)).kind).toBe('acknowledged');
    await deliverReceipt(scene, 'rename');
  });
}
