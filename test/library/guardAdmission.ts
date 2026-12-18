import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import {
  addLibraryRoute, advanceStoreSnapshot, createLibraryClient, encodeLibrary, readLibrary,
  recordKey, removeLibraryItem, renameLibraryItem, updateLibraryWarnings, type LibraryRecords,
  type LibraryRemote, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';
import { checkExport, makeRecords } from './syncScene';

const deck = { kind: 'deck', id: 'small' } as const;
const route = { kind: 'route', id: 'route' } as const;
const environment = { kind: 'environment', id: 'environment' } as const;
const deckKey = recordKey('deck', deck.id);
const environmentKey = recordKey('environment', environment.id);
type Target = typeof deck | typeof environment | typeof route;
type Connect = (owner: string) => Required<LibraryRemote>;

function createSibling(records: LibraryRecords, id: string) {
  const library = readLibrary(records);
  return valueOf(encodeLibrary(valueOf(addLibraryRoute(library, { ...library.routes[0], id }))));
}

function removeTarget(records: LibraryRecords, target: Target) {
  const library = readLibrary(records);
  if (target.kind !== 'environment') {
    return valueOf(encodeLibrary(valueOf(removeLibraryItem(library, target, true))));
  }
  return valueOf(encodeLibrary(updateLibraryWarnings(library, {
    environments: library.environments.filter(row => row.id !== environment.id),
    decks: { small: { ...library.decks[0].warnings, environmentId: null } },
  })));
}

async function startTabs(connect: Connect) {
  const owner = crypto.randomUUID();
  const remote = connect(owner);
  const factory = new IDBFactory();
  const first = createIndexedDbStore(owner, factory);
  const second = createIndexedDbStore(owner, factory);
  const submitted: string[] = [];
  const statuses: SaveStatus[] = [];
  function openTab(store: typeof first, clientId: string) {
    let sequence = 0;
    return createLibraryClient({ store, clientId, createChangeId: () => clientId + ++sequence,
      onStatus(status) {
        if (clientId === 'author') statuses.push(status);
      },
      remote: {
        read: remote.read.bind(remote),
        isAcknowledged: remote.isAcknowledged.bind(remote),
        publish(uid, change) {
          submitted.push(change.id);
          return remote.publish(uid, change);
        },
      },
    });
  }
  const author = openTab(first, 'author');
  const other = openTab(second, 'other');
  onTestFinished(async () => {
    author.close();
    other.close();
    await first.close();
    await second.close();
  });
  const library = readLibrary(makeRecords().records);
  const assigned = updateLibraryWarnings(library, {
    environments: library.environments,
    decks: { small: { ...library.decks[0].warnings, environmentId: environment.id } },
  });
  const records = valueOf(encodeLibrary(assigned));
  await author.open(owner);
  const initial = await author.consent(true);
  await author.save(initial, records, initial.selection);
  await author.whenIdle();
  const base = await other.open(owner);
  expect(base.pending).toEqual([]);
  expect(submitted).toEqual(['author1']);
  async function queueSibling(id: string) {
    const current = await second.readShared(owner);
    const queued = await other.save(current, createSibling(current.records, id), current.selection);
    expect(queued.pending.at(-1)?.guards).toEqual([deckKey]);
    await other.whenIdle();
    return second.readShared(owner);
  }
  async function refreshUnrelated() {
    const current = await second.readShared(owner);
    const library = readLibrary(current.records);
    const environments = [...library.environments, { id: 'X', name: 'X', revision: 1, cardIds: [] }];
    const more = valueOf(encodeLibrary({ ...library, environments }));
    const change = await second.commit(owner, 'other', current, more, current.selection, 'X');
    expect(await remote.publish(owner, change.pending.at(-1)!)).toMatchObject({
      kind: 'acknowledged', changeId: 'X',
    });
    const result = await other.refreshReceipts();
    if (result.kind === 'failed') throw new Error(result.code);
    expect(result.snapshot.pending.map(row => row.id)).not.toContain('X');
    return result.snapshot;
  }
  async function remove(confirmation: StoreSnapshot, target: Target, explicit: boolean) {
    const item = explicit && target.kind !== 'environment' ? target : undefined;
    const after = item ? confirmation.records : removeTarget(confirmation.records, target);
    const result = await author.save(confirmation, after, confirmation.selection, item);
    expect(result.owner).toBe(owner);
    if (result.refusal) expect(statuses.at(-1)).toEqual({ kind: 'saved' });
    else if (result.consent) expect(statuses.at(-1)).toEqual({ kind: 'saving' });
    else expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'consent' });
    expect(canRetrySave(statuses.at(-1)!)).toBe(false);
    return result;
  }
  async function verify(target: Target, before: LibraryRecords, siblings: string[]) {
    if (!(await first.readShared(owner)).consent) await author.consent(true);
    await author.whenIdle();
    const current = await first.readShared(owner);
    expect(current.pending).toEqual([]);
    expect(statuses.at(-1)).toEqual({ kind: 'saved' });
    expect(canRetrySave(statuses.at(-1)!)).toBe(false);
    for (const id of submitted) expect(getChangeOutcome(current, id)).toBe('acknowledged');
    expect(await first.listConflicts(owner)).toEqual([]);
    checkExport(current, removeTarget(before, target));
    const result = await remote.read(owner);
    if (result.kind === 'failed') throw new Error(result.code);
    expect(result.image.records).toEqual(current.records);
    expect(result.image.missing).toEqual([]);
    const published = readLibrary(result.image.records);
    expect(published.problems).toEqual([]);
    expect(published.routes.map(row => row.id).sort()).toEqual(siblings);
    expect(published.decks).toHaveLength(target === deck ? 0 : 1);
    expect(result.image.records[environmentKey]).toBe(target === environment
      ? undefined : records[environmentKey]);
    if (target !== deck) {
      expect(published.decks[0].warnings.environmentId).toBe(target === environment
        ? null : environment.id);
    }
    for (const id of siblings) {
      const key = recordKey('route', id);
      expect(result.image.records[key]).toBe(before[key]);
    }
  }
  return { author, other, base, first, owner, remote, submitted, queueSibling, refreshUnrelated,
    remove, verify };
}

export function checkGuardAdmission(connect: Connect) {
  const paths = ['pending', 'acknowledged', 'mixed chain', 'receipt refresh', 'remote guard'];
  for (const explicit of [true, false]) {
    const targets = explicit ? [route] : [route, environment];
    const cases: { target: Target; path: string }[] = targets.flatMap(target =>
      paths.map(path => ({ target, path })));
    cases.push({ target: deck, path: 'receipt refresh then acknowledgement' });
    it.each(cases)(
      `C64/C68: ${explicit ? 'explicit' : 'inferred'} $target.kind deletion across $path`,
      async ({ target, path }) => {
        const tabs = await startTabs(connect);
        const { other, base, first, owner, remote, queueSibling, refreshUnrelated } = tabs;
        let confirmation = base;
        if (path === 'remote guard') {
          const sibling = advanceStoreSnapshot(base, createSibling(base.records, 'S'),
            base.selection, 'device').pending[0];
          expect((await remote.publish(owner, sibling)).kind).toBe('acknowledged');
          await refreshUnrelated();
        } else {
          if (path === 'pending' || path.startsWith('receipt refresh')) await other.consent(false);
          const firstGuard = await queueSibling('S');
          if (path === 'mixed chain') {
            expect(firstGuard.pending).toEqual([]);
            await other.consent(false);
            await queueSibling('T');
          }
          if (path.startsWith('receipt refresh')) {
            confirmation = firstGuard;
            const refreshed = await refreshUnrelated();
            expect(refreshed.pending.map(row => row.id)).toEqual(['other1']);
            expect(refreshed.revisions[deckKey]).toBe('author1');
            if (target === deck) {
              confirmation = refreshed;
              await other.consent(true);
              await other.whenIdle();
            }
          }
        }
        const current = await first.readShared(owner);
        expect(current.pending).toHaveLength(['pending', 'mixed chain', 'receipt refresh']
          .includes(path) ? 1 : 0);
        expect(confirmation.records[deckKey]).toBe(current.records[deckKey]);
        const accepted = await tabs.remove(confirmation, target, explicit);
        expect(accepted.refusal).toBeUndefined();
        const survivors = target === deck ? [] : ['S'];
        if (path === 'mixed chain') survivors.push('T');
        if (target === environment) survivors.push('route');
        await tabs.verify(target, current.records, survivors);
        const expected = ['author1'];
        if (path !== 'remote guard') expected.push('other1');
        if (path === 'mixed chain') expected.push('other2');
        expect(tabs.submitted).toEqual([...expected, 'author2']);
      },
    );
    it.each([deck, ...targets])(
      `C64/C68: ${explicit ? 'explicit' : 'inferred'} $kind deletion needs fresh confirmation after byte restoration`,
      async target => {
        const tabs = await startTabs(connect);
        const { base, first, owner, other, submitted } = tabs;
        const original = await tabs.queueSibling('S');
        const renamed = valueOf(renameLibraryItem(readLibrary(original.records), deck, 'changed'));
        await other.save(original, valueOf(encodeLibrary(renamed)), original.selection);
        await other.whenIdle();
        const edited = await first.readShared(owner);
        await other.save(edited, original.records, base.selection);
        await other.whenIdle();
        const current = await first.readShared(owner);
        expect(current.records).toEqual(original.records);
        expect(current.pending).toEqual([]);
        const refused = await tabs.remove(original, target, explicit);
        expect(refused.refusal?.code).toBe('stale-library');
        expect(await first.readShared(owner)).toEqual(current);
        expect(await first.listConflicts(owner)).toEqual([]);
        expect(submitted).toEqual(['author1', 'other1', 'other2', 'other3']);
        expect((await tabs.remove(current, target, explicit)).refusal).toBeUndefined();
        const survivors = target === deck ? [] : ['S'];
        if (target === environment) survivors.push('route');
        await tabs.verify(target, current.records, survivors);
      },
    );
    it(`C64/C68: ${explicit ? 'explicit' : 'inferred'} deck deletion rechecks new children`, async () => {
      const tabs = await startTabs(connect);
      const current = await tabs.queueSibling('S');
      const refused = await tabs.remove(tabs.base, deck, explicit);
      expect(refused.refusal?.code).toBe('stale-library');
      expect(await tabs.first.readShared(tabs.owner)).toEqual(current);
      expect((await tabs.remove(current, deck, explicit)).refusal).toBeUndefined();
      await tabs.verify(deck, current.records, []);
    });
  }
}
