import { expect, it } from 'vitest';
import {
  createLibraryClient, encodeLibrary, readLibrary, recordKey,
  updateLibraryDeck,
  type StoreOwner, type StoreSnapshot,
} from '../../src/library';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { checkFrozen, expectInactive, restoreFrozen } from './frozenInputs';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from './adoptionScene';
import { addSibling } from './deletionAdmission';
import { checkExport, startAccount } from './syncScene';

const route = recordKey('route', 'route');
const deck = recordKey('deck', 'small');
const environment = recordKey('environment', 'environment');
const selected = { deckId: 'small', routeId: 'route', branchId: BASELINE_BRANCH_ID };
const deckOnly = { deckId: 'small', routeId: null, branchId: null };

function changeSize(base: StoreSnapshot, partialMainSize: number) {
  const library = readLibrary(base.records);
  const draft = { ...library.decks[0].draft, registration: 'partial' as const, partialMainSize };
  const records = valueOf(encodeLibrary(valueOf(updateLibraryDeck(library, draft))));
  return { ...base.records, [deck]: records[deck] };
}

it.each([
  ['XY', 'D'], ['YX', 'D'], ['XY', 'restored bytes'], ['YX', 'restored bytes'],
])(
  'T138 R1 #1 C62: stale rename Y cannot replace the 55-card draft X, failures %s from %s',
  async (order, base) => {
    const { store, edit, statuses } = await startAccount();
    const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
    const gates = { X: createGate(), Y: createGate() };
    const durableIds = base === 'D' ? ['D'] : ['D', 'R'];
    const ids = [...durableIds, 'X', 'Y'];
    const client = createLibraryClient({ memoryOnly, clientId: 'writer', createChangeId: () => ids.shift()!,
      onStatus: status => statuses.push(status), store: { ...store, async commit(...args) {
        if (durableIds.includes(args[5])) return store.commit(...args);
        await gates[args[5] as keyof typeof gates].paused;
        throw new Error('failed local write');
      } } });
    const original = await client.open('A');
    const partial = await client.save(original, changeSize(original, 50), original.selection);
    const durable = base === 'D' ? partial
      : await client.save(partial, original.records, original.selection);
    const draft = changeSize(durable, 55);
    const stale = edit('deck', 'Y');
    const writes = {
      X: client.save(durable, draft, selected),
      Y: client.save(original, stale, deckOnly),
    };
    for (const id of [...order] as (keyof typeof gates)[]) {
      gates[id].release();
      await expect(writes[id]).rejects.toBeInstanceOf(LocalStorageFailure);
      checkFrozen(memoryOnly, 'A', durable.records, draft, stale);
    }
    await client.open('B');
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    await restoreFrozen(memoryOnly, 'A', durable.records, draft, stale);
    checkExport(await store.readShared('A'), durable.records);
  });

for (const fallback of ['select', 'consent'] as const) {
  it.each(['YFX', 'FYX', 'FXY', 'YXF', 'XYF', 'XFY'])(
    `T138 R1 #2 C62/C74: durable Y, failed X and ${fallback} fallback F after return, %s`,
    async order => {
      const { store, edit, statuses } = await startAccount();
      const ids = ['X', 'Y'];
      const gates = { X: createGate(), Y: createGate() };
      const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
      const client = createLibraryClient({ memoryOnly, clientId: 'writer',
        createChangeId: () => ids.shift()!, onStatus: status => statuses.push(status),
        store: { ...store,
          async commit(...args) {
            const id = args[5] as keyof typeof gates;
            await gates[id].paused;
            if (id === 'Y') return store.commit(...args);
            throw new Error('failed X');
          },
          async select() { throw new Error('failed select'); },
          async consent() { throw new Error('failed consent'); },
        } });
      const original = await client.open('A');
      const x = edit('route', 'X');
      const y = edit('environment', 'Y');
      const writes = {
        X: client.save(original, x, original.selection),
        Y: client.save(original, y, selected),
      };
      checkExport(await client.open('B'), {});
      checkExport(await client.open('A'), original.records);
      let files: string[] | undefined;
      for (const id of [...order] as ('X' | 'Y' | 'F')[]) {
        if (id === 'F') {
          const operation = fallback === 'select' ? client.select(deckOnly) : client.consent(true);
          await expect(operation).rejects.toBeInstanceOf(LocalStorageFailure);
        } else {
          gates[id].release();
          await expectInactive(writes[id]);
        }
        if (id === 'Y' && !files) continue;
        const current = checkFrozen(memoryOnly, 'A', original.records, x, y);
        if (files) expect(current).toEqual(files);
        files = current;
      }
      checkExport(await client.open('B'), {});
      await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, 'A', original.records, x, y)).toEqual(files);
      checkExport(await store.readShared('A'), y);
    });
}

it.each(['before', 'after'])(
  'T138 R1 #2 C74: successful selection completes %s consent fallback on the returning owner',
  async order => {
    const { store, statuses } = await startAccount();
    const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
    const gate = createGate();
    const client = createLibraryClient({ memoryOnly, clientId: 'writer', createChangeId: () => 'unused',
      onStatus: status => statuses.push(status), store: { ...store,
        async select(...args) {
          await gate.paused;
          return store.select(...args);
        },
        async consent() { throw new Error('failed consent'); },
      } });
    const original = await client.open('A');
    const choice = client.select(selected);
    await client.open('B');
    await client.open('A');
    if (order === 'after') await expect(client.consent(true)).rejects.toBeInstanceOf(LocalStorageFailure);
    gate.release();
    await expectInactive(choice);
    expect((await store.readShared('A')).selection).toEqual(selected);
    await expect(client.consent(true)).rejects.toBeInstanceOf(LocalStorageFailure);
    checkFrozen(memoryOnly, 'A', original.records);
    await client.open('B');
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    checkFrozen(memoryOnly, 'A', original.records);
  });

it('T138 R1 #2 C74: earlier select cannot clear a route created and selected during its delay',
  async () => {
    const { store, statuses } = await startAccount();
    const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
    const committed = createGate();
    const release = createGate();
    const client = createLibraryClient({ memoryOnly, clientId: 'writer', createChangeId: () => 'Y',
      onStatus: status => statuses.push(status), store: { ...store,
        async select(...args) {
          const result = await store.select(...args);
          committed.release();
          await release.paused;
          return result;
        },
        async consent() { throw new Error('failed consent'); },
      } });
    const original = await client.open('A');
    const choosing = client.select(deckOnly);
    await committed.paused;
    const both = { ...addSibling(original.records), ...original.records };
    const sibling = { ...selected, routeId: 'sibling' };
    const created = await client.save(original, both, sibling);
    expect(created.selection).toEqual(sibling);
    release.release();
    expect((await choosing).selection).toEqual(sibling);
    await expect(client.consent(true)).rejects.toBeInstanceOf(LocalStorageFailure);
    checkFrozen(memoryOnly, 'A', both);
    await client.open('B');
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    checkFrozen(memoryOnly, 'A', both);
    expect((await store.readShared('A')).selection).toEqual(sibling);
  });

for (const owner of [null, 'A']) {
  it.each([
    ['save', 'before'], ['save', 'after'], ['save', 'failed read'],
    ['save', 'same record'], ['save', 'local conflict'],
    ['select', 'before'], ['selection-only save', 'before'],
  ])(
    `T138 R1 #3 C62/C72: ${owner ?? 'signed-out'} delayed %s keeps Y (%s fallback)`,
    async (operation, order) => {
      const { store, base, edit, statuses } = await startAccount();
      const memoryOnly = new Map<StoreOwner, StoreSnapshot>();
      const ids = operation === 'select' ? ['Y'] : ['X', 'Y'];
      const committed = createGate();
      const release = createGate();
      let failRead = false;
      let holdSelection = operation === 'select';
      const client = createLibraryClient({ memoryOnly, clientId: 'writer', createChangeId: () => ids.shift()!,
        onStatus: status => statuses.push(status), store: { ...store,
          async read(...args) {
            if (failRead) throw new Error('failed adoption read');
            return store.read(...args);
          },
          async commit(...args) {
            const result = await store.commit(...args);
            if (args[5] === 'X') {
              committed.release();
              await release.paused;
            }
            return result;
          },
          async select(...args) {
            if (!holdSelection) throw new Error('failed selection');
            holdSelection = false;
            const result = await store.select(...args);
            committed.release();
            await release.paused;
            return result;
          },
        } });
      if (owner === null) {
        const blank = await store.read(null, 'writer');
        await store.commit(null, 'writer', blank, base.records, blank.selection, 'seed');
      }
      const original = await client.open(owner);
      const x = operation === 'save' ? edit('route', 'X') : original.records;
      const sameRecord = order === 'same record' || order === 'local conflict';
      const y = edit(sameRecord ? 'route' : 'environment', 'Y');
      const expected = sameRecord ? y : { ...x, [environment]: y[environment] };
      const first = operation === 'select' ? client.select(deckOnly)
        : client.save(original, x, deckOnly);
      await committed.paused;
      const source = order === 'same record' ? await store.read(owner, 'writer') : original;
      const second = await client.save(source, y, selected);
      checkExport(second, expected);
      expect(second.selection).toEqual(selected);
      expect(second.conflict).toBe(order === 'local conflict');
      if (order === 'after') {
        await expect(client.select(original.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
      }
      failRead = order === 'failed read';
      release.release();
      if (order === 'after' || failRead) {
        await expect(first).rejects.toBeInstanceOf(LocalStorageFailure);
      } else {
        const result = await first;
        checkExport(result, expected);
        expect(result.selection).toEqual(selected);
        const revisions = { ...original.revisions };
        if (operation === 'save') revisions[route] = 'X';
        revisions[sameRecord ? route : environment] = 'Y';
        expect(result.revisions).toEqual(revisions);
      }
      failRead = false;
      await expect(client.select(original.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
      const inputs = order === 'after' || order === 'failed read' ? [x] : [];
      const files = checkFrozen(memoryOnly, owner, expected, ...inputs);
      checkExport(await client.open('B'), {});
      await expect(client.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(checkFrozen(memoryOnly, owner, expected, ...inputs)).toEqual(files);
      checkExport(await store.readShared(owner), order === 'local conflict' ? x : expected);
    });
}
