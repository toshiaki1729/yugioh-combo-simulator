import { expect, it } from 'vitest';
import {
  addLibraryRoute, createLibraryClient, createMemoryStore, encodeLibrary,
  readLibrary, recordKey, type LibraryRemote, type PendingChange, type SaveStatus,
} from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { checkExport, makeRecords } from './syncScene';

type Service = LibraryRemote & Required<Pick<LibraryRemote, 'read' | 'isAcknowledged'>>;

const deck = recordKey('deck', 'small');
const card = recordKey('card', 'held', '90001');

export function testSuspendedReceipt(connect: (owner: string) => Service) {
  it.each(['before check', 'after negative check', 'never'] as const)(
    'C52: publishes a sibling after local damage with creation committed %s',
    async timing => {
      const owner = crypto.randomUUID();
      const service = connect(owner);
      const submitted: string[] = [];
      const receipts: boolean[] = [];
      const siblingBases: (string | null | undefined)[] = [];
      let delayed: PendingChange | undefined;
      const remote: LibraryRemote = {
        read: service.read.bind(service),
        async isAcknowledged(user, id) {
          const result = await service.isAcknowledged(user, id);
          if (id === 'edit-2' && typeof result === 'boolean') receipts.push(result);
          return result;
        },
        async publish(user, change) {
          submitted.push(change.id);
          if (change.id === 'edit-5') {
            siblingBases.push(change.entries.find(row => row.key === deck)?.baseRevision);
            // 先のタブが送った作成は、別のタブが受領を照合した直後に確定する。
            if (delayed) {
              await service.publish(user, delayed);
              delayed = undefined;
            }
          }
          if (change.id !== 'edit-2') return service.publish(user, change);
          // サーバーに届いた場合も届かなかった場合も、端末では同じ通信失敗になる。
          if (timing === 'before check') await service.publish(user, change);
          if (timing === 'after negative check') delayed = change;
          return { kind: 'failed', code: 'offline' };
        },
      };
      const { records, edit } = makeRecords();
      const store = createMemoryStore();
      const statuses: SaveStatus[] = [];
      let number = 0;
      const client = createLibraryClient({ store, remote, clientId: 'tab',
        createChangeId: () => `edit-${++number}`, onStatus: status => statuses.push(status) });
      await client.open(owner);
      const empty = await client.consent(true);
      await client.save(empty, records, empty.selection);
      await client.whenIdle();
      const base = await store.readShared(owner);
      const source = readLibrary(base.records);
      const book = fromSession(scene(undefined, [90004, 90003])).book;
      const route = { ...source.routes[0], book };
      const first = valueOf(addLibraryRoute(source, { ...route, id: 'held' }));
      const original = valueOf(encodeLibrary(first));
      await client.save(base, original, base.selection);
      await client.whenIdle();
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
      const previous = await service.read(owner);
      if (previous.kind !== 'loaded') throw new Error(previous.code);
      const held = recordKey('route', 'held');
      expect(previous.image.revisions[held]).toBe(timing === 'before check' ? 'edit-2' : undefined);

      const header = recordKey('route', 'route');
      const broken = { ...original, [card]: ' {' };
      const renamed = { ...broken, [header]: edit('route', 'good')[header] };
      const sibling = valueOf(addLibraryRoute(readLibrary(renamed), { ...route, id: 'new' }));
      const final = valueOf(encodeLibrary(sibling));
      let local = await client.consent(false);
      for (const next of [broken, renamed, final]) {
        local = await client.save(local, next, base.selection);
      }
      client.close();
      await client.open(owner);
      await client.consent(true);
      await client.whenIdle();
      await client.retry();

      const downloaded = await service.read(owner);
      if (downloaded.kind !== 'loaded') throw new Error(downloaded.code);
      const { image } = downloaded;
      const accepted = timing !== 'never';
      expect(image.revisions[recordKey('route', 'new')]).toBe('edit-5');
      expect(image.revisions[held]).toBe(accepted ? 'edit-2' : undefined);
      expect(image.records[header]).toBe(renamed[header]);
      expect(image.records[card]).toBe(accepted ? original[card] : undefined);
      const fresh = readLibrary(image.records);
      expect(fresh.problems).toEqual([]);
      expect(fresh.routes.find(row => row.id === 'new')?.book.deck).toEqual(book.deck);
      if (timing === 'after negative check') {
        expect(receipts[0]).toBe(false);
        expect(receipts).toContain(true);
        expect(siblingBases).toEqual(['edit-1', 'edit-2']);
        expect(submitted).toEqual(['edit-1', 'edit-2', 'edit-4', 'edit-5', 'edit-5']);
      } else {
        expect(siblingBases).toEqual([accepted ? 'edit-2' : 'edit-1']);
        expect(submitted).toEqual(['edit-1', 'edit-2', 'edit-4', 'edit-5']);
      }
      const retained = await store.read(owner, 'tab');
      expect(retained.conflict).toBe(false);
      const expected = accepted ? ['edit-3'] : ['edit-2', 'edit-3'];
      expect(retained.pending.map(row => row.id)).toEqual(expected);
      checkExport(retained, final);
      const beforeRecovery = [...submitted];
      expect((await client.loadWinner()).kind).toBe('loaded');
      const reopened = await client.open(owner);
      checkExport(reopened, image.records);
      expect(reopened.pending.map(row => row.id)).toEqual([]);
      expect(reopened.records[recordKey('route', 'new')]).toBe(final[recordKey('route', 'new')]);
      expect(reopened.revisions[deck]).toBe('edit-5');
      const copies = await client.listConflicts();
      expect(copies.map(row => row.id)).toEqual(expected);
      for (const copy of copies) {
        checkExport({ ...base, records: copy.records }, copy.id === 'edit-2' ? original : broken);
      }
      await client.retry();
      expect(submitted).toEqual(beforeRecovery);
    },
  );
}
