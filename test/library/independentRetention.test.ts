import { describe, expect, it } from 'vitest';
import {
  createLibraryClient, createMemoryStore, encodeLibrary, readLibrary, recordKey,
  renameLibraryItem, updateLibraryWarnings, type LibraryRecords, type LibraryStore, type SaveStatus,
} from '../../src/library';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { checkFrozen, expectInactive, restoreFrozen } from './frozenInputs';
import { renameWarningEnvironment } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from './adoptionScene';
import { addSibling } from './deletionAdmission';
import { checkExport, makeRecords, startAccount } from './syncScene';

const environment = recordKey('environment', 'environment');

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
  const memoryOnly = new Map();
  const client = createLibraryClient({ memoryOnly, store: failing, remote, clientId: 'editor',
    createChangeId: () => ids.shift()!, onStatus: status => statuses.push(status) });
  const opened = await client.open('A');
  const records = preparation === 'fixture'
    ? { X: edit('route', 'X'), Y: edit('environment', 'Y') }
    : prepareRoundTrip(opened.records);
  async function checkReturn(...inputs: LibraryRecords[]) {
    expect(await store.readShared('B')).toEqual(other);
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    await restoreFrozen(memoryOnly, 'A', opened.records, ...inputs);
    expect(await store.readShared('A')).toEqual(base);
    expect(await client.open('B')).toEqual(other);
    expect(remote.requests.map(request => request.change.id)).toEqual(['tab-1']);
  }

  return { client, opened, records, fallback, gates, commits, statuses, other, checkReturn,
    memoryOnly };
}

describe.each(['fixture', 'public round trip'] as const)('%s', preparation => {
  for (const when of ['after', 'before']) {
    it.each(['X', 'Y'] as const)(
      `retains both independent renames when local commits fail ${when} switching owners (%s first)`,
      async first => {
        const { client, opened, records, gates, commits, statuses, other, checkReturn,
          memoryOnly } = await startRenames(preparation);
        const saves = {
          X: client.save(opened, records.X, opened.selection),
          Y: client.saveWithOutcome(opened, records.Y, opened.selection),
        };
        expect(commits).toEqual(['X', 'Y']);
        if (when === 'after') expect(await client.open('B')).toEqual(other);
        const before = statuses.length;
        for (const id of [first, first === 'X' ? 'Y' : 'X'] as const) {
          gates[id].release();
          if (when === 'after') await expectInactive(saves[id]);
          else await expect(saves[id]).rejects.toBeInstanceOf(LocalStorageFailure);
          checkFrozen(memoryOnly, 'A', opened.records, records.X, records.Y);
        }
        if (when === 'after') expect(statuses).toHaveLength(before);
        else expect(await client.open('B')).toEqual(other);
        await checkReturn(records.X, records.Y);
      });
  }

  for (const inFlight of ['X', 'Y'] as const) {
    const buffered = inFlight === 'X' ? 'Y' : 'X';
    it.each(['select', 'consent'])(
      `retains ${inFlight} after failed %s, refused independent ${buffered} and an owner switch`,
      async operation => {
        const { client, opened, records, fallback, gates, commits, statuses, other, checkReturn,
          memoryOnly } = await startRenames(preparation, inFlight);
        const first = operation === 'select' ? client.select(opened.selection) : client.consent(true);
        const saving = client.save(opened, records[inFlight], opened.selection);
        fallback.release();
        await expect(first).rejects.toBeInstanceOf(LocalStorageFailure);
        checkFrozen(memoryOnly, 'A', opened.records, records[inFlight]);
        await expect(client.save(opened, records[buffered], opened.selection))
          .rejects.toBeInstanceOf(LocalStorageFailure);
        checkFrozen(memoryOnly, 'A', opened.records, records[inFlight]);
        expect(commits).toEqual([inFlight]);
        expect(await client.open('B')).toEqual(other);
        const before = statuses.length;
        gates[inFlight].release();
        await expectInactive(saving);
        expect(statuses).toHaveLength(before);
        await checkReturn(records[inFlight]);
      });
  }
});

it('keeps a new child when a signed-out deck deletion fails after switching owners', async () => {
  const store = createMemoryStore();
  const memoryOnly = new Map();
  const ids = ['seed', 'deletion', 'sibling'];
  const client = createLibraryClient({ store, memoryOnly, clientId: 'writer',
    createChangeId: () => ids.shift()! });
  const blank = await client.open(null);
  const base = await client.save(blank, makeRecords().records, blank.selection);
  const both = addSibling(base.records);
  const deletion = createGate();
  store.commit = async (_owner, _tab, _base, _records, _selection, _id, target) => {
    if (target) await deletion.paused;
    throw new Error('local write failure');
  };
  const removing = client.save(base, base.records, base.selection, { kind: 'deck', id: 'small' });
  await expect(client.save(base, both, base.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
  checkFrozen(memoryOnly, null, base.records, both);
  await client.open('B');
  deletion.release();
  await expectInactive(removing);
  await expect(client.open(null)).rejects.toBeInstanceOf(LocalStorageFailure);
  await restoreFrozen(memoryOnly, null, base.records, both);
  checkExport(await store.readShared(null), base.records);
});
