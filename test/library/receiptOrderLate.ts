import { isDeepStrictEqual } from 'node:util';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import {
  advanceStoreSnapshot, createLibraryClient, createMemoryStore, recordKey,
  type LibraryRecords, type LibraryRemote, type PendingChange, type PublishResult, type SaveStatus,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { checkExport, makeRecords } from './syncScene';

const deck = recordKey('deck', 'small');
const route = recordKey('route', 'route');
const environment = recordKey('environment', 'environment');
const orders = (['final negative', 'archival'] as const).flatMap(time => [
  ...(['callback', 'restart'] as const).flatMap(delivery =>
    (['none', 'rename', 'delete'] as const).map(later => ({ time, delivery, later }))),
  { time, delivery: 'callback', later: 'refusal' } as const,
  { time, delivery: 'restart', later: 'refusal' } as const,
  { time, delivery: 'restart', later: 'local route' } as const,
  { time, delivery: 'restart', later: 'local deck' } as const,
]);

// 送信開始、サーバーでの確定、元のタブへの応答を別の時点にする。
function holdPublication() {
  let submit!: (change: PendingChange) => void;
  let respond!: (reply: PublishResult) => void;
  const submitted = new Promise<PendingChange>(resolve => { submit = resolve; });
  const response = new Promise<PublishResult>(resolve => { respond = resolve; });
  return { submit, respond, submitted, response };
}

type Connect = (owner: string) => Required<LibraryRemote>;
type Order = typeof orders[number];

async function startRace(connect: Connect, { delivery, time, later }: Order) {
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const service = connect(owner);
  const factory = new IDBFactory();
  const openStore = () => createIndexedDbStore(owner, factory);
  const database = delivery === 'restart' || later === 'refusal' ? openStore() : undefined;
  const store = database ?? createMemoryStore();
  const { records, edit } = makeRecords();
  const blank = await store.consent(owner, 'writer', true);
  const initial = await store.commit(owner, 'writer', blank, records, blank.selection, 'seed');
  expect((await service.publish(owner, initial.pending[0])).kind).toBe('acknowledged');
  const base = await store.settle(owner, 'writer', 'seed', 'saved');
  const otherBlank = await store.readShared(other);
  const untouched = await store.commit(other, 'writer', otherBlank, records, blank.selection, 'X');
  const winning = { ...edit('deck', 'remote deck'),
    [environment]: edit('environment', 'remote environment')[environment] };
  const winner = advanceStoreSnapshot(base, winning, base.selection, 'winner');
  expect((await service.publish(owner, winner.pending[0])).kind).toBe('acknowledged');

  const held = holdPublication();
  const submitted: string[] = [];
  const samples: boolean[] = [];
  let hasRead = false;
  let reply: PublishResult | undefined;
  async function publish() {
    if (later === 'refusal') {
      const rival = { ...winning, [route]: edit('route', 'rival')[route] };
      const change = advanceStoreSnapshot(winner, rival, winner.selection, 'rival');
      expect((await service.publish(owner, change.pending.at(-1)!)).kind).toBe('acknowledged');
    }
    reply = await service.publish(owner, await held.submitted);
  }
  const remote: LibraryRemote = {
    async publish(user, change) {
      expect(user).toBe(owner);
      submitted.push(change.id);
      if (change.id !== 'X') return service.publish(user, change);
      held.submit(change);
      return held.response;
    },
    async isAcknowledged(user, id) {
      const result = await service.isAcknowledged(user, id);
      if (id === 'X' && typeof result === 'boolean') {
        samples.push(result);
        if (hasRead && !reply && time === 'final negative') await publish();
      }
      return result;
    },
    async read(user) {
      const result = await service.read(user);
      hasRead = true;
      return result;
    },
  };
  return { owner, other, service, database, openStore, store, edit, untouched, base, winner,
    winning, held, submitted, samples, remote, publish, getReply: () => reply };
}

type Race = Awaited<ReturnType<typeof startRace>>;

async function verifyReopenedClients(race: Race, { delivery, later }: Order,
  local: LibraryRecords, loss: LibraryRecords, expected: LibraryRecords) {
  const { owner, other, service, database, openStore, store, untouched, base, submitted, remote } = race;
  const hasNewEdit = later === 'local route' || later === 'local deck';
  await database?.close();
  const newConnection = database ? openStore() : undefined;
  const reopened = newConnection ?? store;
  const fresh = createLibraryClient({ store: reopened, remote, clientId: 'writer',
    createChangeId: () => crypto.randomUUID() });
  await fresh.open(owner);
  if (delivery === 'restart') {
    const pendingCopy = (await fresh.listConflicts()).find(row => row.id === 'X');
    if (later === 'refusal') {
      expect(pendingCopy).toMatchObject({ outcome: 'rejected', awaitingReceipt: false });
    } else {
      expect(pendingCopy).toMatchObject({ outcome: 'acknowledged', awaitingReceipt: false });
      expect((await reopened.readShared(owner)).imagePendingIds).toEqual(['X']);
    }
    checkExport({ ...base, records: pendingCopy!.records }, local);
  }
  const remaining = later === 'refusal' ? ['E', 'X'] : ['E'];
  for (let attempt = 0; attempt < 2; attempt++) {
    const refreshed = await fresh.refreshReceipts();
    if (refreshed.kind !== 'loaded') throw new Error(refreshed.code);
    expect(refreshed.archivedChangeIds).toEqual([]);
    expect(refreshed.copies.map(row => row.id).sort()).toEqual(remaining);
    expect(refreshed.snapshot.unresolvedIds ?? []).toEqual([]);
    const pending = refreshed.snapshot.pending.map(row => row.id);
    expect(pending).toEqual(hasNewEdit ? ['Z'] : []);
    if (later !== 'refusal') {
      expect(isDeepStrictEqual(refreshed.snapshot.records, expected)).toBe(true);
      const image = await service.read(owner);
      if (image.kind !== 'loaded') throw new Error(image.code);
      const revisions = { ...image.image.revisions };
      if (hasNewEdit) revisions[later === 'local route' ? route : deck] = 'Z';
      expect(refreshed.snapshot.revisions).toEqual(revisions);
    }
    for (const row of await fresh.listConflicts()) {
      expect(row).toMatchObject({ outcome: 'rejected', awaitingReceipt: false });
      checkExport({ ...base, records: row.records }, row.id === 'X' ? local : loss);
    }
    for (const clientId of ['writer', 'reader', 'fresh']) {
      const snapshot = await reopened.read(owner, clientId);
      expect(isDeepStrictEqual(snapshot.records, refreshed.snapshot.records)).toBe(true);
      expect(snapshot.revisions).toEqual(refreshed.snapshot.revisions);
      expect(snapshot.missing ?? []).toEqual([]);
      expect(snapshot.conflict).toBe(false);
    }
    if (later !== 'refusal') await reopened.settle(owner, 'writer', 'X', 'saved');
    await reopened.settle(owner, 'writer', 'X', 'conflict');
  }
  if (!hasNewEdit) await fresh.retry();
  expect(submitted).toEqual(['E', 'X']);
  expect(await reopened.readShared(other)).toEqual(untouched);
  expect(await reopened.listConflicts(other)).toEqual([]);
  await newConnection?.close();
}

export function testLateReceipts(connect: Connect) {
  it('settles archived X when another tab edits during the callback read', async () => {
    const race = await startRace(connect, {
      time: 'archival', delivery: 'callback', later: 'none',
    });
    const { store, owner, other, untouched, edit, remote, winning, held, submitted } = race;
    const reader = createLibraryClient({ store, remote, clientId: 'reader',
      createChangeId: () => crypto.randomUUID() });
    const writer = createLibraryClient({ store, remote, clientId: 'writer',
      createChangeId: () => 'X' });
    const base = await writer.open(owner);
    const local = edit('route', 'X');
    await writer.save(base, local, base.selection);
    await held.submitted;
    await reader.open(owner);
    const result = await reader.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    expect(result.archivedChangeIds).toEqual(['X']);
    checkExport(result.snapshot, winning);
    await race.publish();
    const newer = { ...winning, [environment]: edit('environment', 'Z')[environment] };
    const read = remote.read!;
    let inserted = false;
    remote.read = async user => {
      const image = await read(user);
      if (!inserted) {
        inserted = true;
        await store.commit(owner, 'reader', result.snapshot, newer, base.selection, 'Z');
      }
      return image;
    };
    held.respond(race.getReply()!);
    await writer.whenIdle();
    expect(inserted).toBe(true);
    const current = await store.readShared(owner);
    expect(current.unresolvedIds ?? []).not.toContain('X');
    expect(await reader.listConflicts()).toEqual([]);
    expect(current.revisions[route]).toBe('X');
    expect(current.revisions[environment]).toBe('Z');
    expect(submitted.filter(id => id === 'X')).toHaveLength(1);
    const expected = { ...newer, [route]: local[route] };
    for (const id of ['writer', 'reader', 'fresh']) {
      checkExport(await store.read(owner, id), expected);
    }
    expect(await store.readShared(other)).toEqual(untouched);
  });

  it.each(orders)('review 3 #1: X after $time, $delivery, $later', async order => {
    const { delivery, later, time } = order;
    const race = await startRace(connect, order);
    const { store, owner, service, edit, base, winner, winning, held, samples, remote } = race;
    const reader = createLibraryClient({ store, remote, clientId: 'reader',
      createChangeId: () => 'E' });
    const statuses: SaveStatus[] = [];
    const writer = createLibraryClient({ store, remote, clientId: 'writer',
      createChangeId: () => 'X', onStatus: status => statuses.push(status) });
    const loss = edit('environment', 'local environment');
    await reader.save(await reader.open(owner), loss, base.selection);
    await reader.whenIdle();
    expect(await reader.listConflicts()).toMatchObject([
      { id: 'E', outcome: 'rejected', awaitingReceipt: false },
    ]);
    const local = { ...loss, [route]: edit('route', 'X')[route] };
    await writer.save(await writer.open(owner), local, base.selection);
    await held.submitted;
    const idle = writer.whenIdle();
    const result = await reader.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    expect(samples.slice(-2)).toEqual([false, false]);
    expect(result.snapshot.pending).toEqual([]);
    expect(result.snapshot.unresolvedIds).toEqual(['X']);
    expect(result.archivedChangeIds).toEqual(['X']);
    expect(result.copies.map(row => row.id).sort()).toEqual(['E', 'X']);
    expect(result.copies.find(row => row.id === 'E')).toMatchObject({
      outcome: 'rejected', awaitingReceipt: false,
    });
    expect(result.copies.find(row => row.id === 'X')).toMatchObject({
      clientId: 'writer', outcome: 'uncertain', awaitingReceipt: true,
      items: [{ key: route, operation: 'update' }],
    });
    for (const row of result.copies) {
      checkExport({ ...base, records: row.records }, row.id === 'X' ? local : loss);
    }
    expect(isDeepStrictEqual(result.snapshot.records, winning)).toBe(true);
    expect(result.snapshot.revisions).toEqual(winner.revisions);
    if (time === 'archival') {
      const absent = await reader.refreshReceipts();
      if (absent.kind !== 'loaded') throw new Error(absent.code);
      expect(absent.copies.map(row => row.id).sort()).toEqual(['E', 'X']);
      expect(absent.copies.find(row => row.id === 'X')?.awaitingReceipt).toBe(true);
      await race.publish();
    }
    const reply = race.getReply();
    expect(reply?.kind).toBe(later === 'refusal' ? 'conflict' : 'acknowledged');

    const accepted = { ...winning, [route]: local[route] };
    const change = advanceStoreSnapshot(winner, accepted, winner.selection, 'X');
    let expected = later === 'refusal' ? winning : accepted;
    if (later === 'rename' || later === 'delete') {
      const values = later === 'rename' ? edit('route', 'Y') : edit('deletion', 'second');
      expected = { ...values, [deck]: winning[deck], [environment]: winning[environment] };
      const next = advanceStoreSnapshot({ ...change, pending: [] }, expected, change.selection, 'Y');
      expect((await service.publish(owner, next.pending.at(-1)!)).kind).toBe('acknowledged');
    }
    const hasNewEdit = later === 'local route' || later === 'local deck';
    if (hasNewEdit) {
      const key = later === 'local route' ? route : deck;
      const value = edit(later === 'local route' ? 'route' : 'deck', 'local Z')[key];
      const next = await store.commit(owner, 'reader', result.snapshot, { ...winning, [key]: value },
        base.selection, 'Z');
      expect(next.pending.map(row => row.id)).toEqual(['Z']);
      expected = { ...expected, [key]: value };
    }
    // 他のタブが先に受領を確認しても、遅れて届く同じ受領で Y を X に戻さない。
    if (delivery === 'callback' && later === 'rename') {
      const received = await reader.refreshReceipts();
      if (received.kind !== 'loaded') throw new Error(received.code);
      expect(received.copies.map(row => row.id)).toEqual(['E']);
      expect(isDeepStrictEqual(received.snapshot.records, expected)).toBe(true);
    }
    if (delivery === 'restart') writer.close();
    held.respond(reply!);
    await idle;
    if (delivery === 'callback') {
      const resolved = await store.readShared(owner);
      expect(resolved.unresolvedIds ?? []).toEqual([]);
      if (later !== 'refusal') {
        expect(isDeepStrictEqual(resolved.records, expected)).toBe(true);
        expect((await reader.listConflicts()).map(row => row.id)).toEqual(['E']);
      } else {
        expect((await reader.listConflicts()).find(row => row.id === 'X')).toMatchObject({
          outcome: 'rejected', awaitingReceipt: false,
        });
      }
      await writer.retry();
      const status = statuses.at(-1);
      if (later !== 'refusal' && status?.kind === 'conflict') {
        expect(status.keys).not.toContain(route);
      }
      const after = await store.readShared(owner);
      expect(after).toEqual(resolved);
      if (later !== 'refusal') {
        expect(status?.kind).not.toBe('unsaved');
      } else {
        expect(after.conflict).toBe(false);
        expect(after.pending).toEqual([]);
        expect(after.revisions[route]).not.toBe('X');
        expect(after.records[route]).not.toBe(local[route]);
      }
    }
    reader.close();
    writer.close();
    await verifyReopenedClients(race, order, local, loss, expected);
  });
}
