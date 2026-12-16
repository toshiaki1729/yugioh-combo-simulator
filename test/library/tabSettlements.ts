import { expect, it, onTestFinished } from 'vitest';
import {
  createLibraryClient, recordKey, type LibraryRemote, type LibraryStore,
  type PendingChange, type PublishResult, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { makeBarrier, selection } from './overlap';
import { checkExport, makeRecords } from './syncScene';
import { createTabs } from './tabDelivery';

type Connect = (owner: string) => Required<LibraryRemote>;
const route = recordKey('route', 'route');
const offline = { kind: 'unsaved', code: 'offline' } as const;
const saved = { kind: 'saved' } as const;
const refused = { kind: 'failed', code: 'quota', definitive: true } as const;
const failed = { kind: 'failed', code: 'offline' } as const;

function hold<T>() {
  let release!: (result: T) => void;
  const wait = new Promise<T>(resolve => { release = resolve; });
  return { wait, release };
}

async function setup(connect: Connect, legacy = false) {
  const tabs = createTabs();
  const { first, second } = tabs;
  if (legacy) {
    for (const { store } of [first, second]) {
      delete store.partitionOf;
      delete store.versionOf;
    }
  }
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const services = new Map<string, Required<LibraryRemote>>([
    [owner, connect(owner)], [other, connect(other)],
  ]);
  const { records, edit } = makeRecords();
  const submitted: [string, string][] = [];
  const next: ((change: PendingChange) => Promise<PublishResult>)[] = [];
  const remote: Required<LibraryRemote> = {
    isAcknowledged: (user, id) => services.get(user)!.isAcknowledged(user, id),
    read: user => services.get(user)!.read(user),
    publish(user, change) {
      submitted.push([user, change.id]);
      const action = next.shift();
      return action ? action(change) : services.get(user)!.publish(user, change);
    },
  };
  async function initialize(user: string, id: string) {
    const store = first.store;
    const initial = await store.consent(user, 'writer', true);
    const local = await store.commit(user, 'writer', initial, records, initial.selection, id);
    expect(await services.get(user)!.publish(user, local.pending[0])).toMatchObject({
      kind: 'acknowledged', changeId: id,
    });
    await store.settle(user, 'writer', id, 'saved');
  }
  await initialize(owner, 'seed');
  await initialize(other, 'seed-b');

  async function observe(store: LibraryStore, clientId: string) {
    const statuses: SaveStatus[] = [];
    const ids = ['X', 'Y'];
    const client = createLibraryClient({ store, remote, clientId, createChangeId: () => ids.shift()!,
      onStatus: status => statuses.push(status) });
    let visible = await client.open(owner);
    const stop = client.subscribe(snapshot => { visible = snapshot; });
    function close() {
      stop();
      client.close();
    }
    onTestFinished(close);
    return {
      client, statuses, close, display(snapshot: StoreSnapshot) { visible = snapshot; },
      check(user: string, revision: string, expected: SaveStatus, retry: boolean) {
        expect(visible.owner).toBe(user);
        expect(visible.revisions[route]).toBe(revision);
        checkExport(visible, revision.startsWith('seed') ? records : edit('route', revision));
        expect(statuses.at(-1)).toEqual(expected);
        expect(canRetrySave(statuses.at(-1)!)).toBe(retry);
      },
    };
  }
  const writer = await observe(first.store, 'writer');
  const observer = await observe(second.store, 'observer');
  const base = await first.store.read(owner, 'writer');
  const local = edit('route', 'X');
  async function change() {
    writer.display(await writer.client.save(base, local, base.selection));
  }
  async function publishOffline() {
    const drain = tabs.barrier();
    next.push(async () => failed);
    await change();
    await writer.client.whenIdle();
    await drain();
    writer.check(owner, 'X', offline, true);
    observer.check(owner, 'seed', offline, true);
    expect(submitted).toEqual([[owner, 'X']]);
    const queue = await second.store.readShared(owner);
    expect(queue.pending.map(row => [row.id, row.error])).toEqual([['X', 'offline']]);
    expect(getChangeOutcome(queue, 'X')).toBe('uncertain');
  }
  async function archiveInFlight() {
    const started = hold<PendingChange>();
    const reply = hold<PublishResult>();
    next.push(change => {
      started.release(change);
      return reply.wait;
    });
    const drain = tabs.barrier();
    await change();
    await started.wait;
    const result = await observer.client.loadWinner();
    if (result.kind !== 'loaded') throw new Error(result.code);
    observer.display(result.snapshot);
    await drain();
    observer.check(owner, 'seed', saved, false);
    expect(result.snapshot.unresolvedIds).toEqual(['X']);
    expect(result.copies[0]).toMatchObject({ id: 'X', outcome: 'uncertain', records: local });
    return { reply, idle: writer.client.whenIdle() };
  }
  return { ...tabs, owner, other, writer, observer, next, services, submitted, change,
    edit, local, archiveInFlight, publishOffline };
}

export function testTabSettlements(connect: Connect) {
  it.each(['catchUp', 'select', 'readCopies'] as const)(
    'T138 R3 #5: delayed %s cannot reinstate offline X after an IndexedDB peer retry',
    async operation => {
      const { owner, writer, observer, second, barrier, publishOffline, submitted } =
        await setup(connect);
      await publishOffline();
      const blocked = makeBarrier();
      const { read } = second.store;
      let holding = true;
      second.store.read = async (...args) => {
        const delay = holding;
        const snapshot = await read(...args);
        if (delay) {
          expect(snapshot.pending).toMatchObject([{ id: 'X', error: 'offline' }]);
          await blocked.hold();
        }
        return snapshot;
      };
      const drain = barrier();
      const delayed = operation === 'select'
        ? observer.client.select(selection) : observer.client[operation]();
      await blocked.entered;
      holding = false;
      expect(await writer.client.retry()).toBe(true);
      await drain();
      writer.check(owner, 'X', saved, false);
      observer.check(owner, 'seed', saved, false);
      const before = observer.statuses.length;
      blocked.release();
      const result = await delayed;
      if (typeof result === 'boolean') expect(result).toBe(true);
      else expect(result.pending).toEqual([]);
      if (typeof result !== 'boolean' && 'selection' in result) {
        expect(result.selection).toEqual(selection);
        observer.display(result);
      }
      for (const status of observer.statuses.slice(before)) expect(status).toEqual(saved);
      observer.check(owner, operation === 'select' ? 'X' : 'seed', saved, false);
      const shared = await second.store.readShared(owner);
      expect(shared.pending).toEqual([]);
      expect(getChangeOutcome(shared, 'X')).toBe('acknowledged');
      expect(submitted).toEqual([[owner, 'X'], [owner, 'X']]);
    });

  it('C66 C73: a lost receipt checked by another tab settles a pending ID in both editors',
    async () => {
      const { owner, writer, observer, next, services, submitted, change, barrier, second } =
        await setup(connect);
      next.push(async change => {
        expect((await services.get(owner)!.publish(owner, change)).kind).toBe('acknowledged');
        return failed;
      });
      const initial = barrier();
      await change();
      await writer.client.whenIdle();
      await initial();
      writer.check(owner, 'X', offline, true);
      observer.check(owner, 'seed', offline, true);
      const drain = barrier();
      const result = await observer.client.refreshReceipts();
      if (result.kind !== 'loaded') throw new Error(result.code);
      observer.display(result.snapshot);
      await drain();
      writer.check(owner, 'X', saved, false);
      observer.check(owner, 'X', saved, false);
      const latest = await second.store.readShared(owner);
      expect(latest.pending).toEqual([]);
      expect(getChangeOutcome(latest, 'X')).toBe('acknowledged');
      expect(submitted).toEqual([[owner, 'X']]);
    });

  it('C66 C73: the writer closes its editor and adapter before a late definitive refusal',
    async () => {
      const { owner, writer, observer, first, second, submitted, barrier, archiveInFlight, local } =
        await setup(connect);
      const { reply, idle } = await archiveInFlight();
      writer.close();
      await first.store.close();
      const start = observer.statuses.length;
      const drain = barrier();
      reply.release(refused);
      await idle;
      await drain(true);
      expect(observer.statuses.length).toBeGreaterThan(start);
      observer.check(owner, 'seed', saved, false);
      expect(await observer.client.readCopies()).toMatchObject({
        copies: [{ id: 'X', outcome: 'rejected', awaitingReceipt: false, records: local }],
        pending: [], unresolvedIds: [],
      });
      expect(getChangeOutcome(await second.store.readShared(owner), 'X')).toBe('rejected');
      expect(submitted).toEqual([[owner, 'X']]);
    });

  it('C67 C73: A’s late refusal leaves B’s held retry, revision and submissions unchanged',
    async () => {
      const { owner, other, writer, observer, first, next, submitted, barrier, archiveInFlight,
        edit, services } = await setup(connect);
      const { reply, idle } = await archiveInFlight();
      const before = barrier();
      const base = await writer.client.open(other);
      const local = edit('route', 'Y');
      next.push(async () => refused);
      const queued = await writer.client.save(base, local, base.selection);
      writer.display(queued);
      await writer.client.whenIdle();
      await before();
      writer.check(other, 'Y', { kind: 'unsaved', code: 'quota' }, true);
      const started = hold<PendingChange>();
      const resume = hold<PublishResult>();
      next.push(change => {
        started.release(change);
        return resume.wait;
      });
      const dispatched = barrier();
      const retry = writer.client.retry();
      const attempted = await started.wait;
      await dispatched();
      expect(attempted.id).toBe(queued.pending[0].id);
      writer.check(other, 'Y', { kind: 'saving' }, false);
      const previous = await first.store.readShared(other);
      const statuses = writer.statuses.length;
      const drain = barrier();
      reply.release(refused);
      await idle;
      await drain();
      observer.check(owner, 'seed', saved, false);
      expect(await first.store.readShared(other)).toEqual(previous);
      expect(writer.statuses.slice(statuses).every(row => row.kind === 'saving')).toBe(true);
      writer.check(other, 'Y', { kind: 'saving' }, false);
      expect(submitted).toEqual([[owner, 'X'], [other, 'Y'], [other, 'Y']]);
      const completed = barrier();
      resume.release(await services.get(other)!.publish(other, attempted));
      await retry;
      await completed();
      writer.check(other, 'Y', saved, false);
      expect(getChangeOutcome(await first.store.readShared(other), 'Y')).toBe('acknowledged');
      expect(submitted).toEqual([[owner, 'X'], [other, 'Y'], [other, 'Y']]);
    });

  it.each([false, true])(
    'C69 C73: newly retryable work and a different failure reason reach a saved observer (legacy %s)',
    async legacy => {
      const { owner, writer, observer, next, submitted, barrier, publishOffline, first } =
        await setup(connect, legacy);
      await publishOffline();
      next.push(async () => refused);
      const drain = barrier();
      await writer.client.retry();
      await drain();
      const quota = { kind: 'unsaved', code: 'quota' } as const;
      writer.check(owner, 'X', quota, true);
      observer.check(owner, 'seed', quota, true);
      const final = barrier();
      await observer.client.retry();
      await final();
      writer.check(owner, 'X', saved, false);
      observer.check(owner, 'seed', saved, false);
      const latest = await first.store.readShared(owner);
      expect(latest.pending).toEqual([]);
      expect(getChangeOutcome(latest, 'X')).toBe('acknowledged');
      expect(submitted).toEqual([[owner, 'X'], [owner, 'X'], [owner, 'X']]);
    });
}
