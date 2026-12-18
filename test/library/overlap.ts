import { expect, it } from 'vitest';
import {
  createLibraryClient, createMemoryStore, recordKey,
  type LibraryRemote, type LibraryStore, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { createGate } from './adoptionScene';
import { prepareMixedAssignment } from './mixedOutcomes';
import { checkExport, makeRecords } from './syncScene';

export type Connect = (owner: string) => Required<LibraryRemote>;

export function makeBarrier() {
  const entered = createGate();
  const exit = createGate();
  return {
    entered: entered.paused,
    release: exit.release,
    async hold() {
      entered.release();
      await exit.paused;
    },
  };
}

export const route = recordKey('route', 'route');
export const environment = recordKey('environment', 'environment');
export const selection = { deckId: 'small', routeId: 'route', branchId: null };
export const saved = { kind: 'saved' } as const;
export const sending = { kind: 'saving' } as const;
export const offline = { kind: 'unsaved', code: 'offline' } as const;

export async function seedAccount(connect: Connect) {
  const owner = crypto.randomUUID();
  const service = connect(owner);
  const { records, edit } = makeRecords();
  const store = createMemoryStore();
  const empty = await store.consent(owner, 'author', true);
  const seed = await store.commit(owner, 'author', empty, records, empty.selection, 'seed');
  expect(await service.publish(owner, seed.pending[0])).toEqual({
    kind: 'acknowledged', changeId: 'seed',
  });
  const base = await store.settle(owner, 'author', 'seed', 'saved');
  return { owner, service, store, base, records, edit };
}

export function watchClient(store: LibraryStore, remote: LibraryRemote, clientId = 'author',
  changeIds = ['X', 'Y']) {
  const statuses: SaveStatus[] = [];
  let next = 0;
  let nextStatus: ((status: SaveStatus) => void) | undefined;
  function observeNextStatus() {
    return new Promise<SaveStatus>(resolve => { nextStatus = resolve; });
  }
  const memoryOnly = new Map();
  const client = createLibraryClient({ store, remote, clientId, memoryOnly,
    createChangeId: () => changeIds[next++],
    onStatus(value) {
      statuses.push(value);
      nextStatus?.(value);
      nextStatus = undefined;
    } });
  let visible: StoreSnapshot | undefined;
  const stop = client.subscribe(snapshot => { visible = snapshot; });
  function show(snapshot: StoreSnapshot) {
    visible = snapshot;
    return snapshot;
  }
  return { client, statuses, show, stop, memoryOnly, observeNextStatus, displayed: () => visible! };
}

// 手元で受け付けた X の内容と、送信結果を返した順番だけから期待値を決める。
export function testFailedReads(connect: Connect) {
  for (const path of ['blocked deletion', 'receipt refresh', 'mixed assignment']) {
    for (const accepted of [true, false]) {
      it.each(['upload', 'read'])(
        `C54 C63: ${path}, failed read and ${accepted ? 'successful' : 'offline'} upload, %s first`,
        async first => {
          const upload = makeBarrier();
          const read = makeBarrier();
          const mixed = path === 'mixed assignment';
          const refreshing = path === 'receipt refresh';
          const scene = mixed ? await prepareConflict(connect) : await prepareBlocked(connect, refreshing);
          const { client, service, store, owner, remote, statuses, submitted, before,
            records, key, id, expectedRevision } = scene;
          const failure = { kind: 'failed', code: 'offline' } as const;
          const conflict = { kind: 'conflict', keys: [key] } as const;
          const initial: SaveStatus = mixed ? { ...conflict, retry: 'offline' } : offline;
          const active: SaveStatus = mixed ? initial : sending;
          const settled: SaveStatus = accepted ? (mixed ? conflict : saved) : initial;
          async function check(expected: SaveStatus, dispatched: boolean, done: boolean) {
            const { visible } = scene;
            expect(visible.owner).toBe(owner);
            expect(visible.revisions[key]).toBe(expectedRevision);
            checkExport(visible, records);
            expect(statuses.at(-1)).toEqual(expected);
            expect(canRetrySave(statuses.at(-1)!)).toBe(expected === initial);
            expect(submitted).toEqual(dispatched ? [...before, id] : before);
            const shared = await store.readShared(owner);
            const hasReceipt = done && accepted;
            expect(shared.pending.map(row => row.id)).toEqual(hasReceipt ? [] : [id]);
            expect(getChangeOutcome(shared, id)).toBe(hasReceipt ? 'acknowledged' : 'uncertain');
            if (done && !accepted) expect(shared.pending[0].error).toBe('offline');
          }

          if (!refreshing) await check(initial, false, false);
          const stop = client.subscribe(snapshot => { scene.visible = snapshot; });
          remote.publish = async (user, change) => {
            submitted.push(change.id);
            await upload.hold();
            return accepted ? service.publish(user, change) : failure;
          };
          if (refreshing) remote.isAcknowledged = async () => {
            await read.hold();
            return failure;
          };
          else remote.read = async () => {
            await read.hold();
            return failure;
          };
          if (refreshing) scene.visible = await scene.startUpload!();
          const pending = refreshing ? client.whenIdle() : client.retry();
          await upload.entered;
          await check(active, true, false);
          const loading = refreshing ? client.refreshReceipts() : client.loadWinner();
          await read.entered;
          if (first === 'upload') {
            upload.release();
            await pending;
            await check(settled, true, true);
          } else {
            read.release();
            expect(await loading).toEqual(failure);
            await check(active, true, false);
          }
          read.release();
          upload.release();
          expect(await loading).toEqual(failure);
          await pending;
          await check(settled, true, true);
          expect(await service.isAcknowledged(owner, id)).toBe(accepted);
          if (mixed) {
            expect(statuses).not.toContainEqual(saved);
            for (const reopen of [false, true]) {
              const current = reopen ? await client.open(owner) : await client.removeConflict('rename');
              checkExport(current, scene.independent!);
              expect(statuses.at(-1)).toEqual(accepted ? saved : offline);
              expect(canRetrySave(statuses.at(-1)!)).toBe(!accepted);
              expect(submitted).toEqual([...before, id]);
              expect(await client.listConflicts()).toEqual([]);
            }
            if (!accepted) {
              remote.publish = async (user, change) => {
                submitted.push(change.id);
                return service.publish(user, change);
              };
              await client.retry();
              expect(submitted).toEqual([...before, id, id]);
              expect(statuses.at(-1)).toEqual(saved);
            }
          }
          stop();
        });
    }
  }
}

async function prepareConflict(connect: Connect) {
  const owner = crypto.randomUUID();
  const service = connect(owner);
  const scene = await prepareMixedAssignment(owner, service);
  return { ...scene, owner, service, records: scene.loss, key: recordKey('deck', 'D'),
    id: 'assignment-3', expectedRevision: 'rename', startUpload: undefined,
    before: ['assignment-1', 'assignment-2', 'assignment-3'] };
}

async function prepareBlocked(connect: Connect, refreshing: boolean) {
  const { owner, service, store, base, edit } = await seedAccount(connect);
  const submitted: string[] = [];
  const statuses: SaveStatus[] = [];
  const remote: Required<LibraryRemote> = {
    read: service.read.bind(service),
    isAcknowledged: service.isAcknowledged.bind(service),
    async publish(_user, change) {
      submitted.push(change.id);
      return { kind: 'failed', code: 'offline' };
    },
  };
  const client = createLibraryClient({ store, remote, clientId: 'author',
    createChangeId: () => submitted.length ? 'delete' : 'X',
    onStatus: value => statuses.push(value) });
  await client.open(owner);
  const records = edit('route', 'X');
  const startUpload = () => client.save(base, records, base.selection);
  let visible = base;
  if (!refreshing) {
    const pending = await startUpload();
    await client.whenIdle();
    visible = await client.save(pending, edit('deletion', 'second'), pending.selection,
      { kind: 'route', id: 'route' });
    expect(visible.refusal?.code).toBe('deletion-pending');
  }
  return { client, service, store, owner, remote, statuses, submitted, visible, records, startUpload,
    key: route, id: 'X', expectedRevision: 'X', independent: undefined, before: refreshing ? [] : ['X'] };
}
