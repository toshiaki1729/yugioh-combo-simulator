import { expect, it } from 'vitest';
import {
  advanceStoreSnapshot, createLibraryClient, createMemoryStore, recordKey,
  type LibraryRemote, type PendingChange, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { createGate } from './adoptionScene';
import { checkExport, makeRecords } from './syncScene';

const route = recordKey('route', 'route');
const environment = recordKey('environment', 'environment');

// 送信側の結果を待つ間に別の端末が X を受領させ、同じ経路をさらに変更する。
export function testOwnerHistory(connect: (owner: string) => Required<LibraryRemote>) {
  for (const volatile of [true, false]) {
    it.each(['before receipt', 'after receipt'])(
      `owner history: second edit (volatile ${volatile}) %s while the first response is held`,
      async timing => {
        const owner = crypto.randomUUID();
        const store = createMemoryStore();
        const { records, edit } = makeRecords();
        const device = connect(owner);
        const empty = await store.consent(owner, 'writer', true);
        const initial = await store.commit(owner, 'writer', empty, records, empty.selection, 'seed');
        expect((await device.publish(owner, initial.pending[0])).kind).toBe('acknowledged');
        const base = await store.settle(owner, 'writer', 'seed', 'saved');
        const dispatches: PendingChange[] = [];
        const dispatched = createGate();
        const response = createGate();
        const history: SaveStatus[] = [];
        const ids = ['X', 'Y'];
        const memoryOnly = new Map();
        const author = createLibraryClient({ memoryOnly,
          clientId: 'writer', createChangeId: () => ids.shift()!,
          onStatus: status => history.push(status),
          store: { ...store, async commit(...args) {
            if (volatile && args[5] === 'Y') throw new Error('local failure');
            return store.commit(...args);
          } },
          remote: {
            read: device.read.bind(device),
            isAcknowledged: device.isAcknowledged.bind(device),
            async publish(user, change) {
              dispatches.push(change);
              if (change.id !== 'X') return device.publish(user, change);
              dispatched.release();
              await response.paused;
              return { kind: 'failed', code: 'offline' };
            },
          },
        });
        const other = createLibraryClient({ store, clientId: 'observer', remote: device,
          createChangeId: () => 'unused' });
        let view: StoreSnapshot = await author.open(owner);
        const stop = author.subscribe(next => { view = next; });
        const stopOther = other.subscribe(() => {});
        const first = edit('route', 'X');
        const second = { ...first, [environment]: edit('environment', 'Y')[environment] };
        const deck = recordKey('deck', 'small');
        const deviceEdit = { ...first, [deck]: edit('deck', 'remote')[deck] };
        let acceptedY = false;
        let receivedX = false;
        let receivedY = false;
        async function check() {
          const isMemory = acceptedY && volatile;
          const shared = await store.readShared(owner);
          expect(view.owner).toBe(owner);
          expect(view.revisions[route]).toBe('X');
          expect(view.revisions[environment]).toBe(acceptedY && !volatile ? 'Y' : 'seed');
          const merged = acceptedY && !volatile && timing === 'after receipt';
          const local = acceptedY && !volatile ? second : first;
          expect(view.revisions[deck]).toBe(merged ? 'device' : 'seed');
          checkExport(view, merged ? { ...local, [deck]: deviceEdit[deck] } : local);
          expect(dispatches.map(change => change.id)).toEqual(receivedY ? ['X', 'Y'] : ['X']);
          expect(getChangeOutcome(shared, 'X')).toBe(receivedX ? 'acknowledged' : 'uncertain');
          expect(getChangeOutcome(shared, 'Y')).toBe(receivedY ? 'acknowledged' : 'unsubmitted');
          expect(shared.pending.map(change => change.id)).toEqual([
            ...receivedX ? [] : ['X'], ...acceptedY && !volatile && !receivedY ? ['Y'] : [],
          ]);
          const waiting = !receivedX || (acceptedY && !receivedY);
          if (isMemory) {
            checkFrozen(memoryOnly, owner, first, second);
            return;
          }
          const expected = waiting ? 'saving' : 'saved';
          expect(history.at(-1)).toEqual({ kind: expected });
          expect(canRetrySave(history.at(-1)!)).toBe(false);
        }
        async function change() {
          const saving = author.save(view, second, view.selection);
          if (volatile) await expect(saving).rejects.toBeInstanceOf(LocalStorageFailure);
          else view = await saving;
          acceptedY = true;
          await check();
        }
        view = await author.save(view, first, base.selection);
        await dispatched.paused;
        await check();
        const foreign = await other.open('B');
        await other.consent(true);
        await check();
        expect((await store.readShared('B')).records).toEqual(foreign.records);
        await other.open(owner);
        if (timing === 'before receipt') await change();
        expect((await device.publish(owner, dispatches[0])).kind).toBe('acknowledged');
        const remoteBase = advanceStoreSnapshot(base, first, base.selection, 'X');
        const independent = advanceStoreSnapshot({ ...remoteBase, pending: [] },
          deviceEdit, base.selection, 'device');
        expect((await device.publish(owner, independent.pending[0])).kind).toBe('acknowledged');
        const result = await other.refreshReceipts();
        expect(result.kind).toBe('loaded');
        receivedX = true;
        await check();
        if (timing === 'after receipt') await change();
        response.release();
        await author.whenIdle();
        receivedY = !volatile;
        await check();
        if (volatile) {
          await author.open('B');
          await expect(author.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
          await restoreFrozen(memoryOnly, owner, first, second);
        }
        const image = await device.read(owner);
        if (image.kind !== 'loaded') throw new Error(image.code);
        expect(image.image.records).toEqual({ ...independent.records,
          [environment]: (receivedY ? second : first)[environment] });
        stop();
        stopOther();
      });
  }
}
