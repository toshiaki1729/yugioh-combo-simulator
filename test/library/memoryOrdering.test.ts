import { expect, it } from 'vitest';
import {
  createLibraryClient, recordKey,
  type LibraryStore, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { getLocalFailure, LocalStorageFailure } from '../../src/library/localFailure';
import { checkFrozen, expectInactive, restoreFrozen } from './frozenInputs';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { createGate } from './adoptionScene';
import { addSibling } from './deletionAdmission';
import { checkExport, startAccount } from './syncScene';

const environmentKey = recordKey('environment', 'environment');
const chosen = { deckId: 'small', routeId: 'route', branchId: BASELINE_BRANCH_ID };
const cleared = { deckId: null, routeId: null, branchId: null };
const deck = { ...cleared, deckId: 'small' };

async function prepare(canSelect = false) {
  const { store, remote, base, edit } = await startAccount();
  const returning = createGate();
  const releaseRead = createGate();
  const gates = { fallback: createGate(), X: createGate(), S: createGate(), Y: createGate() };
  let shouldPause = false;
  const ids: (keyof typeof gates)[] = [];
  async function failFallback(): Promise<never> {
    await gates.fallback.paused;
    throw new Error('storage unavailable');
  }
  const failing: LibraryStore = {
    ...store, select: canSelect ? store.select : failFallback, consent: failFallback,
    async read(owner, clientId) {
      const snapshot = await store.read(owner, clientId);
      if (owner === 'A' && shouldPause) {
        returning.release();
        await releaseRead.paused;
      }
      return snapshot;
    },
    async commit(_owner, _clientId, _base, _records, _selection, id) {
      await gates[id as keyof typeof gates].paused;
      throw new Error('failed local write');
    },
  };
  const statuses: SaveStatus[] = [];
  const memoryOnly = new Map<string | null, StoreSnapshot>();
  const create = () => createLibraryClient({ store: failing, remote, memoryOnly, clientId: 'writer',
    createChangeId: () => ids.shift()!, onStatus: status => statuses.push(status) });
  const client = create();
  const opened = await client.open('A');
  const renamed = edit('route', 'X');
  const environment = edit('environment', 'Y');

  return { base, client, create, ids, opened, gates, memoryOnly, statuses,
    renamed, environment, edit, store, releaseRead, pauseRead() {
      shouldPause = true;
      return returning.paused;
    } };
}

for (const operation of ['select', 'consent'] as const) {
  it.each(['during', 'after'] as const)(
    `C62 review 6 #1: X fails %s returning read, followed by failing ${operation} and reopening`,
    async timing => {
      const { client, ids, gates, opened, renamed, memoryOnly,
        pauseRead, releaseRead } = await prepare();
      ids.push('X');
      const write = client.save(opened, renamed, chosen);
      expect((await client.open('B')).records).toEqual({});
      const reading = pauseRead();
      const reopening = client.open('A');
      await reading;
      if (timing === 'after') {
        releaseRead.release();
        checkExport(await reopening, opened.records);
      }
      gates.X.release();
      await expectInactive(write);
      const frozen = checkFrozen(memoryOnly, 'A', opened.records, renamed);
      if (timing === 'during') {
        releaseRead.release();
        await expect(reopening).rejects.toBeInstanceOf(LocalStorageFailure);
      }
      expect(getLocalFailure(memoryOnly, 'B')).toBeUndefined();
      gates.fallback.release();
      const fallback = operation === 'select' ? client.select(deck) : client.consent(true);
      expect(client.failed()).toBe(true);
      if (timing === 'during') await expectInactive(fallback);
      else await expect(fallback).rejects.toBeInstanceOf(LocalStorageFailure);
      checkExport(await client.open('B'), {});
      await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, 'A', opened.records, renamed)).toEqual(frozen);
    });
}

// 失敗の前に受け付けた入力だけを保持し、以降は選択も変更も拒否する。
for (const fallback of ['select', 'consent']) {
  for (const entry of ['select', 'save', 'saveWithOutcome', 'edit', 'clear', 'none', 'onlyX']) {
    for (const timing of ['active', 'away', 'returned'] as const) {
      it.each(['X', 'SX', 'XS'])(
        `C74 reviews 8–10 #1: ${fallback}, ${entry}, ${timing}, failures %s`, async failures => {
          const { base, client, ids, gates, opened, renamed, environment,
            memoryOnly, statuses, store } = await prepare();
          const start = fallback === 'select' ? client.select(cleared) : client.consent(true);
          const selection = entry === 'clear' || entry === 'onlyX' ? chosen : cleared;
          const writes = new Map<string, Promise<StoreSnapshot>>();
          if (failures.includes('S')) {
            ids.push('S');
            writes.set('S', client.save(opened, opened.records, deck));
          }
          ids.push('X', 'Y');
          writes.set('X', client.save(opened, renamed, selection));
          gates.fallback.release();
          await expect(start).rejects.toBeInstanceOf(LocalStorageFailure);
          const frozen = checkFrozen(memoryOnly, 'A', base.records, renamed);
          if (entry !== 'none' && entry !== 'onlyX') {
            if (entry === 'edit') {
              await expect(client.saveWithOutcome(opened, environment, chosen))
                .rejects.toBeInstanceOf(LocalStorageFailure);
            } else if (entry === 'save') {
              await expect(client.save(opened, base.records, chosen))
                .rejects.toBeInstanceOf(LocalStorageFailure);
            } else if (entry === 'saveWithOutcome') {
              await expect(client.saveWithOutcome(opened, base.records, chosen))
                .rejects.toBeInstanceOf(LocalStorageFailure);
            } else {
              await expect(client.select(chosen)).rejects.toBeInstanceOf(LocalStorageFailure);
            }
            if (entry === 'clear') {
              await expect(client.select(cleared)).rejects.toBeInstanceOf(LocalStorageFailure);
            }
          }
          if (timing !== 'active') checkExport(await client.open('B'), {});
          if (timing === 'returned') {
            await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
          }
          const count = statuses.length;
          for (const id of failures) {
            gates[id === 'X' ? 'X' : 'S'].release();
            const completed = writes.get(id)!;
            if (timing === 'active') await expect(completed).rejects.toBeInstanceOf(LocalStorageFailure);
            else await expectInactive(completed);
            expect(checkFrozen(memoryOnly, 'A', base.records, renamed)).toEqual(frozen);
            expect(statuses).toHaveLength(count);
          }
          checkExport(await client.open('B'), {});
          await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
          expect(checkFrozen(memoryOnly, 'A', base.records, renamed)).toEqual(frozen);
          expect(await store.readShared('A')).toEqual(base);
        });
    }
  }
}

// 同じ入力順を正常な書き込みでも通し、保存の完了順が選択を戻さないことを確かめる。
for (const entry of ['select', 'save', 'saveWithOutcome', 'edit', 'clear', 'none']) {
  const orders = ['active', 'away', 'returned'].flatMap(timing =>
    ['XS', 'SX'].map(order => ({ timing, order })));
  it.each(orders)(
    `C74 delayed successful X and S keep the later ${entry} selection ($timing, $order)`,
    async ({ timing, order }) => {
      const { store, edit } = await startAccount();
      const ids = ['S', 'X', 'Y'];
      const gates = { S: createGate(), X: createGate() };
      const ready = createGate();
      const client = createLibraryClient({ clientId: 'writer', createChangeId: () => ids.shift()!,
        store: { ...store, async commit(...args) {
          const result = await store.commit(...args);
          const id = args[5];
          if (id === 'X') ready.release();
          if (id === 'S' || id === 'X') await gates[id].paused;
          return result;
        } } });
      const original = await client.open('A');
      const x = edit('route', 'X');
      const y = { ...x, [environmentKey]: edit('environment', 'Y')[environmentKey] };
      const selecting = client.save(original, original.records, deck);
      const writing = client.save(original, x, chosen);
      await ready.paused;
      const base = await store.read('A', 'writer');
      const selected = entry === 'clear' ? cleared : deck;
      const selection = entry === 'none' ? chosen : selected;
      const records = entry === 'edit' ? y : x;
      if (entry === 'save') await client.save(base, x, selection);
      if (entry === 'saveWithOutcome' || entry === 'edit') {
        await client.saveWithOutcome(base, records, selection);
      }
      if (entry === 'select' || entry === 'clear') await client.select(selection);
      await client.consent(false);
      if (timing !== 'active') await client.open('B');
      if (timing === 'returned') await client.open('A');
      for (const id of [...order] as ('X' | 'S')[]) {
        gates[id].release();
        const request = id === 'X' ? writing : selecting;
        if (timing === 'active') {
          const result = await request;
          const earlier = entry === 'none' && order === 'SX' && id === 'S';
          expect(result.selection).toEqual(earlier ? deck : selection);
          checkExport(result, records);
        } else await expectInactive(request);
      }
      await client.open('B');
      const reopened = await client.open('A');
      expect(reopened.selection).toEqual(selection);
      expect(reopened.pending.map(row => row.id)).toEqual(entry === 'edit' ? ['X', 'Y'] : ['X']);
      checkExport(reopened, records);
    });
}

it.each(['XY', 'YX'])(
  'C74 concurrent same-record renames X then Y before switching, failures %s keep both files',
  async order => {
    const { client, ids, gates, opened, renamed, edit, memoryOnly } = await prepare();
    const second = edit('route', 'Y');
    ids.push('X', 'Y');
    const writes = { X: client.save(opened, renamed, chosen), Y: client.save(opened, second, deck) };
    for (const id of [...order] as ('X' | 'Y')[]) {
      gates[id].release();
      await expect(writes[id]).rejects.toBeInstanceOf(LocalStorageFailure);
      checkFrozen(memoryOnly, 'A', opened.records, renamed, second);
    }
    await client.open('B');
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    await restoreFrozen(memoryOnly, 'A', opened.records, renamed, second);
  });

it('C74 a successful selection survives the delayed failure of an earlier save', async () => {
  const { ids, gates, client, opened, renamed, memoryOnly } = await prepare(true);
  ids.push('X');
  const write = client.save(opened, renamed, cleared);
  // 別の書き込みに成功した場合も、後から届く失敗で元に戻さない。
  const saved = await client.select(chosen);
  expect(saved.selection).toEqual(chosen);
  await client.open('B');
  await client.open('A');
  gates.X.release();
  await expectInactive(write);
  await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
  checkFrozen(memoryOnly, 'A', opened.records, renamed);
});

it.each(['select', 'select then save', 'save then select'])(
  'C74 a failed select while away locks only its owner, deliveries %s', async order => {
    const { client, ids, gates, opened, renamed, memoryOnly, statuses } = await prepare();
    ids.push('X');
    const write = order === 'select' ? undefined : client.save(opened, renamed, chosen);
    const selected = client.select(deck);
    await client.open('B');
    async function failWrite() {
      gates.X.release();
      await expectInactive(write!);
    }
    if (order === 'save then select') await failWrite();
    gates.fallback.release();
    await expectInactive(selected);
    if (order === 'select then save') await failWrite();
    expect(statuses.at(-1)).toEqual({ kind: 'localOnly' });
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    checkFrozen(memoryOnly, 'A', opened.records, ...write ? [renamed] : []);
  });

it('C74 a failed select while away never installs its old image over a later durable edit', async () => {
  const { client, gates, store, base, environment, memoryOnly } = await prepare();
  const selected = client.select(deck);
  await client.open('B');
  await store.commit('A', 'writer', base, environment, base.selection, 'Y');
  gates.fallback.release();
  await expectInactive(selected);
  await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
  checkFrozen(memoryOnly, 'A', base.records);
  checkExport(await store.readShared('A'), environment);
});

it.each(['independent', 'same'])(
  'C62 a late failure after two owner switches preserves the newer %s durable edit',
  async scope => {
    const { store, edit } = await startAccount();
    const gate = createGate();
    const ids = ['X', 'Y'];
    const memoryOnly = new Map<string | null, StoreSnapshot>();
    const client = createLibraryClient({ memoryOnly, clientId: 'writer', createChangeId: () => ids.shift()!,
      store: { ...store, async commit(...args) {
        if (args[5] !== 'X') return store.commit(...args);
        await gate.paused;
        throw new Error('storage unavailable');
      } } });
    const opened = await client.open('A');
    const x = edit('environment', 'X');
    const y = edit(scope === 'independent' ? 'route' : 'environment', 'Y');
    const write = client.save(opened, x, chosen);
    await client.open('B');
    checkExport(await client.save(await client.open('A'), y, deck), y);
    await client.open('B');
    gate.release();
    await expectInactive(write);
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    await restoreFrozen(memoryOnly, 'A', y, x);
    checkExport(await store.readShared('A'), y);
  });

it.each(['before', 'after', 'before while away', 'before after returning'])(
  'C62 keeps independent edits across owner switches (durable Y relative to failed X: %s)',
  async timing => {
    const { store, base, edit } = await startAccount();
    const gates = { X: createGate(), Y: createGate() };
    const ids = ['X', 'Y'];
    const memoryOnly = new Map<string | null, StoreSnapshot>();
    const client = createLibraryClient({ memoryOnly, clientId: 'editor', createChangeId: () => ids.shift()!,
      store: { ...store, async commit(...args) {
        if (args[5] === 'X') {
          await gates.X.paused;
          throw new Error('failed X');
        }
        if (timing === 'before after returning') await gates.Y.paused;
        const committed = await store.commit(...args);
        await gates.Y.paused;
        return committed;
      } } });
    const opened = await client.open('A');
    const x = edit('route', 'X');
    const y = edit('environment', 'Y');
    const first = client.save(opened, x, chosen);
    const second = client.save(opened, y, deck);
    if (timing === 'before while away' || timing === 'before after returning') {
      await client.open('B');
      if (timing === 'before after returning') await client.open('A');
      gates.Y.release();
      await expectInactive(second);
      gates.X.release();
      await expectInactive(first);
    } else if (timing === 'before') {
      gates.Y.release();
      checkExport(await second, y);
      await client.open('B');
      gates.X.release();
      await expectInactive(first);
    } else {
      gates.X.release();
      await expect(first).rejects.toBeInstanceOf(LocalStorageFailure);
      await client.open('B');
      gates.Y.release();
      await expectInactive(second);
    }
    await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
    if (timing === 'before') checkFrozen(memoryOnly, 'A', y, x);
    else checkFrozen(memoryOnly, 'A', base.records, x, y);
    const durable = await store.readShared('A');
    expect(durable.pending.map(row => row.id)).toEqual(['Y']);
    checkExport(durable, y);
  });

it('C74 consent after reopening is blocked by a late failed selection from the previous session', async () => {
  const { client, gates, opened, memoryOnly } = await prepare();
  const choosing = client.select(chosen);
  await client.open('B');
  await client.open('A');
  gates.fallback.release();
  await expectInactive(choosing);
  await expect(client.consent(true)).rejects.toBeInstanceOf(LocalStorageFailure);
  await client.open('B');
  await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
  checkFrozen(memoryOnly, 'A', opened.records);
});

it('C74 a failed selection on a remounted client precedes delivery of X', async () => {
  const { client, create, ids, gates, opened, renamed, memoryOnly } = await prepare();
  ids.push('X');
  const write = client.save(opened, renamed, deck);
  client.close();
  const remounted = create();
  await remounted.open('A');
  gates.fallback.release();
  await expect(remounted.select(chosen)).rejects.toBeInstanceOf(LocalStorageFailure);
  const files = checkFrozen(memoryOnly, 'A', opened.records, renamed);
  gates.X.release();
  await expectInactive(write);
  await remounted.open('B');
  await expect(remounted.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
  expect(checkFrozen(memoryOnly, 'A', opened.records, renamed)).toEqual(files);
});

it.each(['select', 'consent', 'commit'] as const)(
  'C74 an older %s finishes observing after a newer selection or independent failed write',
  async operation => {
    const { store, edit, base } = await startAccount();
    const started = createGate();
    const finish = createGate();
    let hold = false;
    const ids = ['Y', 'X'];
    const memoryOnly = new Map<string | null, StoreSnapshot>();
    const client = createLibraryClient({ memoryOnly, clientId: 'editor', createChangeId: () => ids.shift()!,
      store: {
        ...store, async read(...args) {
          const result = await store.read(...args);
          if (hold) {
            hold = false;
            started.release();
            await finish.paused;
          }
          return result;
        },
        async commit(...args) {
          if (args[5] === 'X') throw new Error('failed X');
          return store.commit(...args);
        },
      } });
    const opened = await client.open('A');
    const x = edit('route', 'X');
    const y = edit('environment', 'Y');
    hold = true;
    const first = operation === 'select' ? client.select(deck)
      : operation === 'consent' ? client.consent(false) : client.save(opened, y, deck);
    await started.paused;
    if (operation === 'commit') {
      await expect(client.save(opened, x, chosen)).rejects.toBeInstanceOf(LocalStorageFailure);
      const files = checkFrozen(memoryOnly, 'A', base.records, x, y);
      finish.release();
      await expect(first).rejects.toBeInstanceOf(LocalStorageFailure);
      await client.open('B');
      await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(checkFrozen(memoryOnly, 'A', base.records, x, y)).toEqual(files);
    } else {
      expect((await client.select(chosen)).selection).toEqual(chosen);
      finish.release();
      const result = await first;
      expect(result.selection).toEqual(chosen);
      checkExport(result, base.records);
      await client.open('B');
      const reopened = await client.open('A');
      expect(reopened.selection).toEqual(chosen);
      checkExport(reopened, base.records);
    }
  });

it('C74 concurrent deck renames keep both inputs on a previously guarded deck', async () => {
  const { store, base, edit } = await startAccount();
  const records = addSibling(base.records);
  const guarded = await store.commit('A', 'writer', base, records, base.selection, 'sibling');
  const key = recordKey('deck', 'small');
  expect(guarded.editRevisions?.[key]).toBe(base.revisions[key]);
  const ids = ['X', 'Y'];
  const memoryOnly = new Map<string | null, StoreSnapshot>();
  const client = createLibraryClient({ memoryOnly, clientId: 'editor', createChangeId: () => ids.shift()!,
    store: { ...store, async commit() { throw new Error('storage'); } } });
  const opened = await client.open('A');
  const x = { ...records, [key]: edit('deck', 'X')[key] };
  const y = { ...records, [key]: edit('deck', 'Y')[key] };
  const first = client.save(opened, x, chosen);
  const second = client.save(opened, y, deck);
  await expect(first).rejects.toBeInstanceOf(LocalStorageFailure);
  await expect(second).rejects.toBeInstanceOf(LocalStorageFailure);
  checkFrozen(memoryOnly, 'A', records, x, y);
});

it.each([
  [{ ...chosen, deckId: 'missing' }, cleared, 'selection-deck-missing'],
  [{ ...chosen, routeId: 'missing' }, deck, 'selection-route-missing'],
  [{ ...chosen, branchId: 'missing' }, chosen, 'selection-branch-missing'],
] as const)('C74 checks a missing selection against retained records (%s)', async (input, target, code) => {
  const { client, ids, gates, opened, renamed, memoryOnly } = await prepare();
  ids.push('X');
  gates.X.release();
  await expect(client.save(opened, renamed, chosen)).rejects.toBeInstanceOf(LocalStorageFailure);
  await expect(client.select(input)).rejects.toBeInstanceOf(LocalStorageFailure);
  checkFrozen(memoryOnly, 'A', opened.records, renamed);

  const healthy = await startAccount();
  const saved = await healthy.client.save(healthy.base, renamed, chosen);
  expect(saved.selection).toEqual(chosen);
  const invalid = await healthy.client.select(input);
  expect(invalid.selectionProblem?.code).toBe(code);
  expect(invalid.selection).toEqual(target);
  checkExport(invalid, renamed);
  await healthy.client.whenIdle();
  await healthy.client.open('B');
  expect((await healthy.client.open('A')).selection).toEqual(target);
});
