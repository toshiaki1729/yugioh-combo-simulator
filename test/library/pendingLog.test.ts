import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { encodeLibrary, recordKey } from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';

function makeRecords(revision: number) {
  return valueOf(encodeLibrary({
    decks: [], routes: [],
    environments: [
      { id: 'stable', name: '共通', cardIds: [], revision: 1 },
      { id: 'edited', name: `環境 ${revision}`, cardIds: [], revision },
    ],
  }));
}

it.each([null, 'account'])(
  'retains only the latest 32 signed-out changes and every account change across reload (%s)',
  async owner => {
    const factory = new IDBFactory();
    const store = createIndexedDbStore('retention', factory);
    let saved = await store.read(owner, 'tab');
    const ids = Array.from({ length: 40 }, (_, index) => `edit-${index + 1}`);
    for (const [index, id] of ids.entries()) {
      saved = await store.commit(owner, 'tab', saved, makeRecords(index + 1), saved.selection, id);
    }
    await store.close();
    const reopened = createIndexedDbStore('retention', factory);
    const restored = await reopened.read(owner, 'tab');
    expect(restored.records).toEqual(makeRecords(40));
    expect(restored.revisions[recordKey('environment', 'stable')]).toBe('edit-1');
    expect(restored.revisions[recordKey('environment', 'edited')]).toBe('edit-40');
    expect(restored.pending.map(change => change.id)).toEqual(owner === null ? ids.slice(-32) : ids);
    expect(restored.pending[0].entries[0].baseRevision).toBe(owner === null ? 'edit-8' : null);
    await reopened.close();
  });
