import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { startOpening, type DeckVersion } from '../../src/core';
import {
  addCard, addKindSlot, convertDeckDraft, createDeckDraft, setPartialMainSize, setRegistration,
} from '../../src/deck';
import {
  addLibraryRoute, createLibraryDeck, createMemoryStore, deleteLibraryRoute, encodeLibrary, exportLibrary,
  MAX_EXPORT_BYTES, MAX_RECORD_BYTES,
  openLibraryRoute, openSavedBranch, parseLibraryExport, readLibrary, recordKey,
  editLibraryRoute, renameLibraryItem, replaceLibraryOpening, updateLibraryBook,
  updateLibraryDeck, updateLibraryWarnings, type Library, type LibraryRecords,
} from '../../src/library';
import { BASELINE_BRANCH_ID, createRouteBook } from '../../src/moves';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog, db } from '../moves/scene';
import { playBook } from '../moves/windowForkScene';
import { setupClient } from './syncScene';

const deckId = 'partial';
const hand = [90002, 90001, 90001, 90003, 90004];
const draft = addKindSlot(hand.reduce((current, id) => addCard(current, 'main', db.getCard(id)!),
  setRegistration(createDeckDraft(deckId), 'partial')), 'spellTrap', 2);
const other = { kind: 'deck', id: 'other' } as const;
const initial = valueOf(createLibraryDeck(valueOf(createLibraryDeck(readLibrary({}), draft, '試験')),
  createDeckDraft(other.id), '別のデッキ'));

function makeLine(name: string, routes: string[], extra: number | undefined, size: number) {
  const edited = extra ? addCard(draft, 'extra', db.getCard(extra)!) : setPartialMainSize(draft, size);
  const expected: DeckVersion = {
    deckId, revision: '9', registration: 'partial', mainTotal: size, context: { format: 'MD' },
    entries: {
      main: [
        { konamiId: 90002, copies: 1, certainty: 'exact' },
        { konamiId: 90001, copies: 2, certainty: 'exact' },
        { konamiId: 90003, copies: 1, certainty: 'exact' },
        { konamiId: 90004, copies: 1, certainty: 'exact' },
        { attributes: { kinds: ['spell', 'trap'] }, copies: 2, certainty: 'exact' },
      ],
      extra: extra ? [{ konamiId: extra, copies: 1, certainty: 'exact' }] : [],
      side: [],
    },
  };
  const beforeOpening = valueOf(updateLibraryDeck(initial, edited));
  const selection = { deckId, routeId: routes[0], branchId: BASELINE_BRANCH_ID };
  return { expected, edited, beforeOpening, selection, routes, name };
}

function addOpenings(library: Library, { routes, name, expected }: ReturnType<typeof makeLine>) {
  const current = library.decks.find(row => row.draft.deckId === deckId)!;
  const converted = convertDeckDraft(current.draft, db.getCard, { format: 'MD' });
  if (!converted.ok) throw new Error(JSON.stringify(converted.problems));
  expect(converted.value).toEqual(expected);
  for (const id of routes) {
    const { opening } = valueOf(startOpening(converted.value, { id, method: 'specified',
      hand: hand.map(konamiId => ({ card: { kind: 'card', konamiId }, use: 'available' })) }));
    const book = valueOf(createRouteBook(converted.value, opening, catalog));
    library = valueOf(addLibraryRoute(library, { id, title: name, book, catalog }));
  }
  return library;
}

function setSpell(library: Library, id: string) {
  const route = valueOf(openLibraryRoute(library, id));
  const opened = valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, db.getCard));
  const set = playBook(opened, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: route.book.opening.hand[0].card.instanceId, slot: 0 });
  return valueOf(updateLibraryBook(library, route, set.book, route.catalog));
}

function encode(library: Library) {
  return valueOf(encodeLibrary(library));
}

it.each(['editLibraryRoute', 'replaceLibraryOpening', 'encodeLibrary'])(
  'C59: %s resolves cloned decks by full value across divergent drafts at one revision', async helper => {
    const first = makeLine('先', ['first'], undefined, 41);
    const second = makeLine('後', ['second'], undefined, 42);
    const withFirst = addOpenings(first.beforeOpening, first);
    const records = encode(addOpenings(valueOf(updateLibraryDeck(withFirst, second.edited)), second));
    const { client, remote, read } = setupClient();
    await client.open('A');
    const empty = await client.consent(true);
    await client.save(empty, records, first.selection);
    await client.whenIdle();
    const saved = await read();
    expect(saved.pending).toEqual([]);
    const library = readLibrary(saved.records);
    expect(library.deckVersions.map(deck => deck.revision)).toEqual(['9', '9']);
    const routes = library.routes.map(route => {
      const { context, ...deck } = structuredClone(route.book.deck);
      const book = { ...route.book, deck: { context, ...deck } };
      if (helper === 'encodeLibrary') return { ...route, book, title: route.title + '変更' };
      if (helper === 'replaceLibraryOpening') return valueOf(replaceLibraryOpening(route, book));
      return valueOf(editLibraryRoute(route, current => ({
        ok: true, value: { ...current, title: current.title + '変更', book },
      })));
    });
    const updated = encode({ ...library, routes });
    await client.save(saved, updated, second.selection);
    await client.whenIdle();
    expect((await read()).pending).toEqual([]);
    const downloaded = (await remote.read('A')).image.records;
    expect(downloaded).toEqual(updated);
    const reopened = readLibrary(downloaded);
    expect(reopened.problems).toEqual([]);
    expect(reopened.deckVersions).toHaveLength(2);
    for (const line of [first, second]) {
      const id = line.selection.routeId;
      const key = recordKey('route', id);
      expect(JSON.parse(updated[key]).value.deckVersionId)
        .toBe(JSON.parse(records[key]).value.deckVersionId);
      expect(valueOf(openLibraryRoute(reopened, id)).book.deck).toEqual(line.expected);
    }
  });

function verifyDownload(records: LibraryRecords, line: ReturnType<typeof makeLine>, isSet: boolean) {
  const text = valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: 'now' }));
  const parsed = valueOf(parseLibraryExport(text));
  expect(parsed.records).toEqual(records);
  const library = readLibrary(parsed.records);
  expect(library.problems).toEqual([]);
  expect(library.decks.find(row => row.draft.deckId === deckId)?.draft).toEqual(line.edited);
  expect(valueOf(openLibraryRoute(library, line.selection.routeId)).book.deck).toEqual(line.expected);
  expect(library.routes.map(row => row.id).sort()).toEqual([...line.routes].sort());
  for (const route of library.routes) {
    expect(route.book.deck).toEqual(line.expected);
    const { session } = valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, db.getCard));
    expect(session.deck).toEqual(line.expected);
    if (isSet && route.id === line.selection.routeId) {
      expect(session.actions).toHaveLength(1);
      const spell = session.state.cards.find(card =>
        card.instanceId === route.book.opening.hand[0].card.instanceId);
      expect(spell?.location).toMatchObject({ zone: 'spellTrap', slot: 0, face: 'down' });
    } else expect(session.actions).toHaveLength(0);
  }
}

it('reuses an existing pin without moving another tab’s equal deck to a different record', () => {
  const first = makeLine('先', ['first'], undefined, 41);
  const second = makeLine('後', ['second'], undefined, 41);
  const records = {
    ...encode(addOpenings(first.beforeOpening, first)),
    ...encode(addOpenings(second.beforeOpening, second)),
  };
  const library = { ...readLibrary(records), originals: records };
  expect(library.deckVersions).toHaveLength(2);
  const edited = library.routes.map(route =>
    valueOf(replaceLibraryOpening(route, structuredClone(route.book))));
  const rewritten = encode({ ...library, routes: edited });
  for (const { id } of edited) {
    const key = recordKey('route', id);
    expect(JSON.parse(rewritten[key]).value.deckVersionId)
      .toBe(JSON.parse(records[key]).value.deckVersionId);
  }
  const { deck } = valueOf(openLibraryRoute(library, 'second')).book;
  const id = 'third';
  const { opening } = valueOf(startOpening(deck, { id, method: 'specified',
    hand: hand.map(konamiId => ({ card: { kind: 'card', konamiId }, use: 'available' })) }));
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const next = encode(valueOf(addLibraryRoute(library, { id, title: id, book, catalog })));
  for (const [key, raw] of Object.entries(records)) expect(next[key]).toBe(raw);
  const loaded = readLibrary(next);
  expect(loaded.problems).toEqual([]);
  expect(loaded.deckVersions).toHaveLength(2);
  expect(valueOf(openLibraryRoute(loaded, 'third')).book.deck)
    .toBe(valueOf(openLibraryRoute(loaded, 'second')).book.deck);
});

it.each(['entries', 'mainTotal'])(
  'keeps pins with the same draft counter and different %s together even after deleting the first route',
  difference => {
    const entries = difference === 'entries';
    const first = makeLine('先', ['original'], entries ? 90101 : undefined, entries ? 40 : 41);
    const second = makeLine('後', ['later'], entries ? 90102 : undefined, entries ? 40 : 42);
    const previous = encode(addOpenings(first.beforeOpening, first));
    const loaded = { ...readLibrary(previous), originals: previous };
    const edited = valueOf(updateLibraryDeck(loaded, second.edited));
    const combined = encode(addOpenings(edited, second));
    const reversed = readLibrary(Object.fromEntries(Object.entries(combined).reverse()));
    expect(reversed.problems).toEqual([]);
    expect(reversed.deckVersions).toHaveLength(2);
    expect(first.expected.revision).toBe(second.expected.revision);
    for (const line of [first, second]) {
      const route = valueOf(openLibraryRoute(reversed, line.selection.routeId));
      expect(route.book.deck).toEqual(line.expected);
    }
    for (const [key, raw] of Object.entries(previous)) {
      if (key !== recordKey('deck', deckId)) expect(combined[key]).toBe(raw);
    }
    const added = addOpenings(reversed, { ...second, routes: ['repeat'] });
    const removed = deleteLibraryRoute(added, 'later');
    const remaining = readLibrary(encode(removed));
    expect(remaining.problems).toEqual([]);
    expect(remaining.deckVersions).toHaveLength(2);
    const played = readLibrary(encode(setSpell(remaining, 'repeat')));
    expect(played.problems).toEqual([]);
    const restored = valueOf(openLibraryRoute(played, 'repeat'));
    expect(restored.book.deck).toEqual(second.expected);
    expect(valueOf(openSavedBranch(restored, BASELINE_BRANCH_ID, db.getCard)).session.actions)
      .toHaveLength(1);
    expect(valueOf(openLibraryRoute(played, 'original')).book.deck).toEqual(first.expected);
  });

it.each([
  { difference: 'entries', separateDraft: false },
  { difference: 'mainTotal', separateDraft: false },
  { difference: 'entries', separateDraft: true },
  { difference: 'mainTotal', separateDraft: true },
])('isolates same-key deck versions with divergent $difference after removing the route creation copy (separate draft $separateDraft)',
  async ({ difference, separateDraft }) => {
    const factory = new IDBFactory();
    const connect = () => createIndexedDbStore('pins', factory);
    const shared = connect();
    const local = connect();
    const winner = setupClient(shared, undefined, 'winner').client;
    const loser = setupClient(local, undefined, 'loser').client;
    const empty = await winner.open(null);
    const seed = await winner.save(empty, encode(initial), empty.selection);
    const stale = await loser.open(null);
    const entries = difference === 'entries';
    const winning = makeLine('先', ['first', 'second'], entries ? 90101 : undefined, entries ? 40 : 41);
    const losing = makeLine('後', ['third', 'fourth'], entries ? 90102 : undefined, entries ? 40 : 42);
    const draftSelection = { deckId, routeId: null, branchId: null };
    const base = separateDraft
      ? await winner.save(seed, encode(winning.beforeOpening), draftSelection) : seed;
    const winningLibrary = addOpenings(winning.beforeOpening, winning);
    const first = await winner.save(base, encode(winningLibrary), winning.selection);
    const previous = separateDraft
      ? await loser.save(stale, encode(losing.beforeOpening), draftSelection) : stale;
    const previousCopies = await loser.listConflicts();
    expect(previousCopies).toHaveLength(separateDraft ? 1 : 0);
    const before = separateDraft
      ? { ...readLibrary(previous.records), originals: previous.records } : losing.beforeOpening;
    const created = encode(addOpenings(before, losing));
    const loss1 = await loser.save(previous, created, losing.selection);
    expect(loss1.isLocalConflict).toBe(true);
    verifyDownload(loss1.records, losing, false);
    const loaded = { ...readLibrary(loss1.records), originals: loss1.records };
    const afterSet = encode(setSpell(loaded, losing.selection.routeId));
    const loss2 = await loser.save(loss1, afterSet, losing.selection);
    expect(loss2.isLocalConflict).toBe(true);
    const renamed = valueOf(renameLibraryItem(winningLibrary, other, 'winner3'));
    const winner3 = await winner.save(first, encode(renamed), winning.selection);
    expect(winner3.conflict).toBe(false);
    const [creation, action] = (await loser.listConflicts()).slice(previousCopies.length);
    expect(creation.records).toEqual(created);
    expect(action.records).toEqual(afterSet);
    const remaining = await loser.removeConflict(creation.id);
    verifyDownload(remaining.records, losing, true);
    winner.close();
    loser.close();
    await Promise.all([shared.close(), local.close()]);

    for (const id of ['loser', 'fresh']) {
      const store = connect();
      const client = setupClient(store, undefined, id).client;
      const primary = await client.open(null);
      verifyDownload(primary.records, id === 'loser' ? losing : winning, id === 'loser');
      expect(readLibrary(primary.records).decks.find(row => row.draft.deckId === other.id)?.name)
        .toBe('winner3');
      const copies = await client.listConflicts();
      expect(copies).toEqual([...previousCopies, action]);
      verifyDownload(copies.at(-1)!.records, losing, true);
      expect((await store.readShared(null)).records).toEqual(encode(renamed));
      client.close();
      await store.close();
    }

    const resumed = connect();
    const current = await resumed.read(null, 'loser');
    const library = { ...readLibrary(current.records), originals: current.records };
    const next = makeLine('続き', ['next'], entries ? 90102 : undefined, entries ? 40 : 42);
    const added = addOpenings(library, next);
    const continued = await resumed.commit(null, 'loser', current, encode(added), next.selection, 'continue');
    expect(readLibrary(continued.records).problems).toEqual([]);
    expect(valueOf(openLibraryRoute(readLibrary(continued.records), 'next')).book.deck).toEqual(losing.expected);
    expect((await resumed.readShared(null)).records).toEqual(encode(renamed));
    await resumed.close();
  });

it('keeps a concurrent route visible when only the warnings conflict on the same draft', async () => {
  const store = createIndexedDbStore('warnings', new IDBFactory());
  const line = makeLine('共通', ['first'], undefined, 41);
  const empty = await store.read(null, 'winner');
  const seed = await store.commit(null, 'winner', empty, encode(line.beforeOpening),
    { ...empty.selection, deckId }, 'seed');
  const shared = addOpenings(line.beforeOpening, line);
  await store.commit(null, 'winner', seed, encode(shared), line.selection, 'opening');
  const settings = updateLibraryWarnings(line.beforeOpening, {
    environments: [],
    decks: { [deckId]: { environmentId: null, additions: [90003], removals: [] } },
  });
  const local = await store.commit(null, 'loser', seed, encode(settings), seed.selection, 'warn');
  expect(local.isLocalConflict).toBe(true);
  verifyDownload(local.records, line, false);
  expect(readLibrary(local.records).decks.find(row => row.draft.deckId === deckId)?.warnings.additions)
    .toEqual([90003]);
  expect((await store.readShared(null)).records).toEqual(encode(shared));
  await store.close();
});

it.each([
  { pin: 'equal', removal: 'before' },
  { pin: 'equal', removal: 'after' },
  { pin: 'divergent', removal: 'before' },
  { pin: 'divergent', removal: 'after' },
])('C60: reopens the Set with an $pin pin after removing its creation copy $removal winner3',
  async ({ pin, removal }) => {
    const factory = new IDBFactory();
    const connect = () => createIndexedDbStore('copy-pins', factory);
    const shared = connect();
    const local = connect();
    const winner = setupClient(shared, undefined, 'winner').client;
    const loser = setupClient(local, undefined, 'loser').client;
    const empty = await winner.open(null);
    const draftSelection = { deckId, routeId: null, branchId: null };
    const seed = await winner.save(empty, encode(initial), draftSelection);
    const stale = await loser.open(null);
    const winning = makeLine('先', ['W'], undefined, 41);
    const losing = makeLine('後', ['L'], undefined, pin === 'equal' ? 41 : 43);
    const first = await winner.save(seed, encode(winning.beforeOpening), draftSelection);
    const second = await winner.save(first, encode(addOpenings(readLibrary(first.records), winning)),
      winning.selection);
    const conflict = await loser.save(stale, encode(losing.beforeOpening), draftSelection);
    const created = encode(addOpenings(readLibrary(conflict.records), losing));
    const loss1 = await loser.save(conflict, created, losing.selection);
    const afterSet = encode(setSpell(readLibrary(loss1.records), 'L'));
    await loser.save(loss1, afterSet, losing.selection);
    const [, creation, action] = await loser.listConflicts();
    expect(creation.records).toEqual(created);
    expect(action.records).toEqual(afterSet);
    if (removal === 'before') await loser.removeConflict(creation.id);
    const loaded = readLibrary(second.records);
    const nextDraft = setPartialMainSize(winning.edited, 42);
    const winner3 = await winner.save(second, encode(valueOf(updateLibraryDeck(loaded, nextDraft))),
      winning.selection);
    if (removal === 'after') await loser.removeConflict(creation.id);
    winner.close();
    loser.close();
    await Promise.all([shared.close(), local.close()]);

    for (const clientId of ['loser', 'fresh']) {
      const connection = connect();
      const reopened = setupClient(connection, undefined, clientId).client;
      const visible = await reopened.open(null);
      const copies = await reopened.listConflicts();
      expect(copies.at(-1)).toEqual(action);
      if (clientId === 'fresh') expect(visible.records).toEqual(winner3.records);
      const records = clientId === 'loser' ? visible.records : copies.at(-1)!.records;
      const text = valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: 'now' }));
      const parsed = readLibrary(valueOf(parseLibraryExport(text)).records);
      expect(parsed.problems).toEqual([]);
      const route = valueOf(openLibraryRoute(parsed, 'L'));
      expect(route.book.deck).toEqual(losing.expected);
      const opened = valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, db.getCard));
      expect(opened.session.actions).toHaveLength(1);
      expect(opened.session.state.cards.find(card =>
        card.instanceId === route.book.opening.hand[0].card.instanceId)?.location)
        .toMatchObject({ zone: 'spellTrap', slot: 0, face: 'down' });
      const continued = addOpenings(parsed, { ...losing, routes: ['next'] });
      expect(readLibrary(encode(continued)).problems).toEqual([]);
      reopened.close();
      await connection.close();
    }
  });

it('C61: keeps a losing view exportable when two valid libraries together exceed MAX_EXPORT_BYTES',
  async () => {
    const store = createMemoryStore();
    const filler = 'a'.repeat(MAX_RECORD_BYTES - 4096);
    const decks = Array.from({ length: MAX_EXPORT_BYTES / MAX_RECORD_BYTES }, (_, index) => ({
      ...initial.decks[0], name: filler, draft: createDeckDraft(String(index)),
    }));
    const baseline = { ...initial, decks: [...decks, ...initial.decks] };
    const empty = await store.read(null, 'winner');
    const base = await store.commit(null, 'winner', empty, encode(baseline), empty.selection, 'base');
    const name = 'b'.repeat(180 * 1024);
    const winning = valueOf(renameLibraryItem(baseline, other, name));
    const winner = encode(valueOf(renameLibraryItem(winning, { kind: 'deck', id: deckId }, 'winner')));
    const loser = encode(valueOf(renameLibraryItem(baseline, { kind: 'deck', id: deckId }, name)));
    const metadata = { exportedAt: 'now', appVersion: 'test' };
    const key = recordKey('deck', deckId);
    expect(exportLibrary({ ...winner, [key]: loser[key] }, metadata).ok).toBe(false);
    await store.commit(null, 'winner', base, winner, base.selection, 'winner');
    const rejected = await store.commit(null, 'loser', base, loser, base.selection, 'loss');
    expect(rejected.conflict).toBe(true);
    const reopened = await store.read(null, 'loser');
    const download = valueOf(exportLibrary(reopened.records, metadata));
    expect(valueOf(parseLibraryExport(download)).records).toEqual(loser);
    expect(reopened.revisions[key]).toBe('loss');
    expect((await store.readShared(null)).records).toEqual(winner);
  }, 30_000);
