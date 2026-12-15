import { describe, expect, it } from 'vitest';
import {
  createLibraryClient, encodeLibrary, InactiveOwnerError, readLibrary, recordKey,
  renameLibraryItem, updateLibraryWarnings, type LibraryRecords, type LibraryStore, type SaveStatus,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { renameWarningEnvironment } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import { checkAdoption, createGate } from './adoptionScene';
import { addSibling } from './deletionAdmission';
import { checkExport, makeRecords, setupClient, startAccount } from './syncScene';

const route = recordKey('route', 'route');
const environment = recordKey('environment', 'environment');
const memory = { kind: 'memoryOnly' } as const;

function prepareRoundTrip(records: LibraryRecords) {
  const library = readLibrary(records);
  const renamed = valueOf(renameLibraryItem(library, { kind: 'route', id: 'route' }, 'X'));
  const updated = updateLibraryWarnings(library, {
    environments: [valueOf(renameWarningEnvironment(library.environments[0], 'Y'))],
    decks: {},
  });
  const X = valueOf(encodeLibrary(renamed));
  const Y = valueOf(encodeLibrary(updated));
  // 内容が同じでも再エンコードでプロパティ順が変わる環境を使う。
  expect(X[environment]).not.toBe(records[environment]);
  expect(JSON.parse(X[environment])).toEqual(JSON.parse(records[environment]));
  return { X, Y };
}

type Preparation = 'fixture' | 'public round trip';
type Change = 'X' | 'Y';

async function startRenames(preparation: Preparation, inFlight: Change = 'X') {
  const { store, remote, base, edit } = await startAccount();
  const blank = await store.readShared('B');
  const other = await store.commit('B', 'other', blank, edit('route', 'B'), blank.selection, 'B1');
  const fallback = createGate();
  const gates = { X: createGate(), Y: createGate() };
  const commits: string[] = [];
  async function failFallback(): Promise<never> {
    await fallback.paused;
    throw new Error('storage unavailable');
  }
  const failing: LibraryStore = {
    ...store, select: failFallback, consent: failFallback,
    async commit(_owner, _clientId, _base, _records, _selection, id) {
      commits.push(id);
      if (id !== 'X' && id !== 'Y') throw new Error('unexpected change');
      await gates[id].paused;
      throw new Error('local write failure');
    },
  };
  const statuses: SaveStatus[] = [];
  const ids = inFlight === 'X' ? ['X', 'Y'] : ['Y', 'X'];
  const client = createLibraryClient({ store: failing, remote, clientId: 'editor',
    createChangeId: () => ids.shift()!, onStatus: status => statuses.push(status) });
  const opened = await client.open('A');
  const records = preparation === 'fixture'
    ? { X: edit('route', 'X'), Y: edit('environment', 'Y') }
    : prepareRoundTrip(opened.records);
  const single = {
    X: { ...base.records, [route]: records.X[route] },
    Y: { ...base.records, [environment]: records.Y[environment] },
  };

  const expected = { ...single.X, [environment]: records.Y[environment] };
  async function checkReturn() {
    expect(await store.readShared('B')).toEqual(other);
    const restored = await client.open('A');
    checkAdoption(restored, expected, statuses, memory);
    const library = readLibrary(restored.records);
    expect(library.routes[0].title).toBe('X');
    expect(library.environments[0].name).toBe('Y');
    expect(canRetrySave(statuses.at(-1)!)).toBe(false);
    expect(restored.revisions).toEqual({ ...base.revisions, [route]: 'X', [environment]: 'Y' });
    expect(restored.pending.map(change => change.id).sort()).toEqual(['X', 'Y']);
    for (const [id, key] of [['X', route], ['Y', environment]]) {
      expect(restored.pending.find(change => change.id === id)?.entries).toEqual([
        { key, value: expected[key], baseRevision: base.revisions[key] },
      ]);
      expect(getChangeOutcome(restored, id)).toBe('unsubmitted');
    }
    await client.retry();
    expect(await store.readShared('A')).toEqual(base);
    expect(await client.open('B')).toEqual(other);
    expect(remote.requests.map(request => request.change.id)).toEqual(['tab-1']);
  }

  return { client, opened, records, fallback, gates, commits, statuses, other, checkReturn,
    single, expected };
}

describe.each(['fixture', 'public round trip'] as const)('%s', preparation => {
  for (const when of ['after', 'before']) {
    it.each(['X', 'Y'] as const)(
      `retains both independent renames when local commits fail ${when} switching owners (%s first)`,
      async first => {
        const { client, opened, records, gates, commits, statuses, other, checkReturn, single,
          expected } = await startRenames(preparation);
        const saves = {
          X: client.save(opened, records.X, opened.selection),
          Y: client.saveWithOutcome(opened, records.Y, opened.selection).then(result => {
            expect(result.isConflict).toBe(false);
            return result.snapshot;
          }),
        };
        expect(commits).toEqual(['X', 'Y']);
        if (when === 'after') expect(await client.open('B')).toEqual(other);
        const before = statuses.length;
        for (const id of [first, first === 'X' ? 'Y' : 'X'] as const) {
          gates[id].release();
          if (when === 'after') await expect(saves[id]).rejects.toBeInstanceOf(InactiveOwnerError);
          else checkAdoption(await saves[id], id === first ? single[id] : expected, statuses, memory);
        }
        if (when === 'after') expect(statuses).toHaveLength(before);
        else expect(await client.open('B')).toEqual(other);
        await checkReturn();
      });
  }

  for (const inFlight of ['X', 'Y'] as const) {
    const buffered = inFlight === 'X' ? 'Y' : 'X';
    it.each(['select', 'consent'])(
      `retains ${inFlight} after failed %s, independent memory-only ${buffered} and an owner switch`,
      async operation => {
        const { client, opened, records, fallback, gates, commits, statuses, other, checkReturn,
          single } = await startRenames(preparation, inFlight);
        const first = operation === 'select' ? client.select(opened.selection) : client.consent(true);
        const saving = client.save(opened, records[inFlight], opened.selection);
        fallback.release();
        const initial = await first;
        checkAdoption(initial, opened.records, statuses, memory);
        const accepted = await client.save(initial, records[buffered], opened.selection);
        checkAdoption(accepted, single[buffered], statuses, memory);
        expect(commits).toEqual([inFlight]);
        expect(await client.open('B')).toEqual(other);
        const before = statuses.length;
        gates[inFlight].release();
        await expect(saving).rejects.toBeInstanceOf(InactiveOwnerError);
        expect(statuses).toHaveLength(before);
        await checkReturn();
      });
  }
});

it('keeps a new child when a signed-out deck deletion fails after switching owners', async () => {
  const { client, store } = setupClient();
  const blank = await client.open(null);
  const base = await client.save(blank, makeRecords().records, blank.selection);
  const both = addSibling(base.records);
  const expected = { ...both, [environment]: base.records[environment] };
  const deletion = createGate();
  store.commit = async (_owner, _tab, _base, _records, _selection, _id, target) => {
    if (target) await deletion.paused;
    throw new Error('local write failure');
  };
  const removing = client.save(base, base.records, base.selection, { kind: 'deck', id: 'small' });
  const retained = await client.save(base, both, base.selection);
  checkExport(retained, expected);
  await client.open('B');
  deletion.release();
  await expect(removing).rejects.toBeInstanceOf(InactiveOwnerError);
  const restored = await client.open(null);
  expect(restored.pending).toEqual(retained.pending);
  checkExport(restored, expected);
});
