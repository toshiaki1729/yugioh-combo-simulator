import { isDeepStrictEqual } from 'node:util';
import { doc, getDoc, getDocs, Transaction } from 'firebase/firestore/lite';
import { expect, it, vi } from 'vitest';
import { createDeckDraft } from '../../src/deck';
import {
  advanceStoreSnapshot, createMemoryStore, encodeLibrary, renameLibraryItem, type PendingChange,
} from '../../src/library';
import { createDeckWarningSetting } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import { fixtureCatalog, makeMediusBook } from '../moves/bookMedius';
import { makeDevice } from './device';

vi.mock('firebase/firestore/lite', async importOriginal => {
  const sdk = await importOriginal<typeof import('firebase/firestore/lite')>();
  return { ...sdk, getDoc: vi.fn(sdk.getDoc), getDocs: vi.fn(sdk.getDocs) };
});

it('keeps publication reads scoped to the edited route with 1, 5 and 10 Medius routes', async () => {
  const { book } = makeMediusBook();
  expect(Object.keys(book.nodes)).toHaveLength(71);
  const decks = [{ name: '試験用', draft: createDeckDraft(book.deck.deckId),
    warnings: createDeckWarningSetting(), revision: '1' }];
  const measurements = [];
  const deletions = [];
  const transactionGet = vi.spyOn(Transaction.prototype, 'get');
  for (const count of [1, 5, 10]) {
    const routes = Array.from({ length: count }, (_, index) =>
      ({ id: String(index), title: '展開', book, catalog: fixtureCatalog }));
    const library = { environments: [], decks, routes };
    const records = valueOf(encodeLibrary(library));
    const owner = crypto.randomUUID();
    const { remote, database } = makeDevice(owner);
    const store = createMemoryStore();
    const blank = await store.read(owner, 'local');
    const initial = await store.commit(owner, 'local', blank, records, blank.selection, 'import');
    expect(initial.pending).toHaveLength(1);
    expect(await remote.publish(owner, initial.pending[0]))
      .toEqual({ kind: 'acknowledged', changeId: 'import' });
    const base = await store.settle(owner, 'local', 'import', 'saved');
    const next = valueOf(renameLibraryItem(library, { kind: 'route', id: '0' }, '変更後'));
    const edited = valueOf(encodeLibrary(next));
    const renamed = advanceStoreSnapshot(base, edited, base.selection, 'rename');
    const change = renamed.pending[0];
    expect(change.entries).toHaveLength(1);

    // 取り込みと検算用の全件取得を除き、公開時の再試行と書き込み後の照合を含める。
    async function publishAndMeasure(pending: PendingChange) {
      vi.mocked(getDoc).mockClear();
      vi.mocked(getDocs).mockClear();
      transactionGet.mockClear();
      expect(await remote.publish(owner, pending))
        .toEqual({ kind: 'acknowledged', changeId: pending.id });
      const queries = await Promise.all(vi.mocked(getDocs).mock.results.map(row => row.value));
      const queryReads = queries.reduce((total, rows) => total + Math.max(1, rows.size), 0);
      const transactionReads = transactionGet.mock.calls.length;
      expect(transactionReads).toBeGreaterThan(0);
      expect(queryReads).toBeGreaterThan(0);
      return vi.mocked(getDoc).mock.calls.length + queryReads + transactionReads;
    }
    const reads = await publishAndMeasure(change);
    measurements.push(reads);
    const state = await getDoc(doc(database, 'users', owner, 'state', 'head'));
    expect(state.get('bytes')).toBe(Buffer.byteLength(JSON.stringify(edited)) - 1);
    expect(isDeepStrictEqual((await makeDevice(owner).read()).records, edited)).toBe(true);
    const item = { kind: 'route' as const, id: '0' };
    const deletion = advanceStoreSnapshot({ ...renamed, pending: [] }, edited, base.selection,
      'delete', item);
    const deletionReads = await publishAndMeasure(deletion.pending[0]);
    deletions.push(deletionReads);
    console.log({ routes: count, records: Object.keys(records).length, reads, deletionReads });
    expect(isDeepStrictEqual((await makeDevice(owner).read()).records, deletion.records)).toBe(true);
  }
  transactionGet.mockRestore();
  expect(measurements[0]).toBeLessThan(125);
  expect(Math.max(...measurements)).toBeLessThanOrEqual(measurements[0] + 2);
  // 追加した各ルートの先頭と索引だけを調べ、別のルートの本文は取得しない。
  expect(deletions[2]).toBeLessThanOrEqual(deletions[0] + 2 * (10 - 1));
});
