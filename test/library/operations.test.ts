import { expect, it, vi } from 'vitest';
import { createDeckDraft, setPartialMainSize } from '../../src/deck';
import {
  encodeLibrary, MAX_EXPORT_BYTES, MAX_RECORD_BYTES, openSavedBranch, readLibrary,
  readRecordKey, recordKey, viewSavedRevision, type Library, type LibraryRoute,
} from '../../src/library';
import {
  addLibraryRoute, createLibraryDeck, importLibraryRecords, listLibraryDecks, listLibraryRoutes,
  openLibraryDeck, openLibraryRoute, removeLibraryItem, renameLibraryItem, updateLibraryBook,
  updateLibraryDeck, updateLibraryWarnings,
} from '../../src/library/operations';
import { createMemoryStore } from '../../src/library/store';
import {
  annotateBookBranch, BASELINE_BRANCH_ID, createRouteBook, getBookRevision, recordBookLanding,
  saveRouteGoals, undoBookAction,
} from '../../src/moves';
import { makeRandomOpening, toggleOpeningUse } from '../../src/opening';
import { createWarningEnvironment, selectWarningEnvironment } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';

const session = scene();
const { deck, catalog, getCard, opening } = session;
const draft = createDeckDraft(deck.deckId);
const firstDeck = valueOf(createLibraryDeck(readLibrary({}), draft, '一つ目'));
const secondDeck = createDeckDraft('second');
const both = valueOf(createLibraryDeck(firstDeck, secondDeck, '二つ目'));
const route: LibraryRoute = { id: 'route', title: '展開', book: fromSession(session).book, catalog };
const initial = valueOf(addLibraryRoute(both, route));
const deckTarget = { kind: 'deck', id: deck.deckId } as const;
const routeTarget = { kind: 'route', id: route.id } as const;
const action = playBook(fromSession(session), { kind: 'procedure', procedure: 'normal' },
  { source: opening.hand[0].card.instanceId, slot: 0 });
const goal = { name: '理想', conditions: [{ alternatives: [{
  konamiId: 90001, cardName: '下級', zone: 'field' as const, count: 1,
}] }] };
const book = valueOf(saveRouteGoals(valueOf(recordBookLanding(action)).book, [goal]));
const played = valueOf(updateLibraryBook(initial, route, book, catalog));

function encode(library: Library) {
  return valueOf(encodeLibrary(library));
}

it('lists each deck’s own opening and current baseline goal, and renames without changing deck versions', () => {
  const renamedDeck = valueOf(renameLibraryItem(played, deckTarget, '名前'));
  const renamed = valueOf(renameLibraryItem(renamedDeck, routeTarget, '別の名前'));
  const saved = readLibrary(encode(renamed));
  expect(saved.problems).toEqual([]);
  expect(listLibraryDecks(saved)).toEqual([
    { id: draft.deckId, name: '名前' }, { id: secondDeck.deckId, name: '二つ目' },
  ]);
  expect(listLibraryRoutes(saved, deck.deckId, getCard)).toMatchObject([{
    id: route.id, title: '別の名前', isLocked: false, baseline: { highest: { name: '理想' } },
    opening: { isFromEarlierVersion: false, hand: ['下級', '下級', '魔法', '罠', 'フィールド魔法']
      .map(label => ({ label, use: 'available' })) },
  }]);
  expect(listLibraryRoutes(saved, secondDeck.deckId, getCard)).toEqual([]);
  expect(valueOf(openLibraryDeck(saved, deck.deckId))).toMatchObject({ draft, revision: '2' });
  expect(valueOf(openLibraryRoute(saved, route.id)).book.deck).toEqual(deck);
  expect(played.decks[0].name).toBe('一つ目');
  expect(played.routes[0].title).toBe('展開');
});

it('samples once, toggles only the same route, and reopens both pinned routes after editing the draft', async () => {
  const random = vi.fn(() => 0);
  const made = valueOf(makeRandomOpening(deck, 'random', random));
  const next = { id: 'new', title: '新規', catalog,
    book: valueOf(createRouteBook(deck, made.opening, catalog)) };
  const added = valueOf(addLibraryRoute(played, next));
  const toggled = valueOf(toggleOpeningUse(next.book.opening, 1));
  const revised = valueOf(updateLibraryBook(added, next, { ...next.book, opening: toggled.opening },
    catalog, 'toggle'));
  expect(revised.routes).toHaveLength(2);
  expect(revised.routes[0]).toBe(played.routes[0]);
  expect(revised.routes[1].book.saveRevision).toBe('1');
  expect(revised.routes[1].book.opening.hand[1].use).toBe('reserved');
  const store = createMemoryStore();
  const base = await store.read(null, 'tab');
  const selected = { deckId: deck.deckId, routeId: next.id, branchId: BASELINE_BRANCH_ID };
  const changed = valueOf(updateLibraryDeck(revised, setPartialMainSize(draft, NaN)));
  await store.commit(null, 'tab', base, encode(changed), selected, 'change');
  const library = readLibrary((await store.read(null, 'tab')).records);
  expect(library.problems).toEqual([]);
  expect(valueOf(openLibraryDeck(library, deck.deckId)).draft.partialMainSize).toBeNaN();
  expect(listLibraryRoutes(library, deck.deckId, getCard).map(row => row.opening.isFromEarlierVersion))
    .toEqual([true, true]);
  const first = valueOf(openLibraryRoute(library, route.id));
  const second = valueOf(openLibraryRoute(library, next.id));
  expect(valueOf(openSavedBranch(first, BASELINE_BRANCH_ID, getCard)).session.deck).toEqual(deck);
  expect(valueOf(openSavedBranch(second, BASELINE_BRANCH_ID, getCard)).session.state).toEqual(toggled.state);
  expect(random).toHaveBeenCalledTimes(5);
});

it('refuses stale editors, opening toggles after moves, duplicate IDs and orphan routes', () => {
  expect(updateLibraryBook(played, route, route.book, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'stale-route' } });
  expect(updateLibraryBook(played, played.routes[0], route.book, catalog, 'toggle'))
    .toMatchObject({ ok: false, diagnostic: { code: 'opening-locked' } });
  expect(createLibraryDeck(played, draft, '別')).toMatchObject({ ok: false, diagnostic: { code: 'duplicate-id' } });
  expect(addLibraryRoute(played, route)).toMatchObject({ ok: false, diagnostic: { code: 'duplicate-id' } });
  expect(addLibraryRoute(readLibrary({}), route)).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  expect(played.routes[0].book).toBe(book);
});

it('keeps the current opening and goal history usable after undoing an annotated move and toggling', () => {
  const noted = valueOf(annotateBookBranch(book, BASELINE_BRANCH_ID,
    { kind: 'breakdown', text: '記録' }));
  const start = valueOf(openSavedBranch({ ...route, book: noted }, BASELINE_BRANCH_ID, getCard));
  const undone = valueOf(undoBookAction(start));
  const saved = valueOf(updateLibraryBook(played, played.routes[0], undone.book, catalog));
  const toggled = valueOf(toggleOpeningUse(undone.book.opening, 0));
  const result = valueOf(updateLibraryBook(saved, saved.routes[0],
    { ...undone.book, opening: toggled.opening }, catalog, 'toggle'));
  const restored = readLibrary(encode(result));
  expect(restored.problems).toEqual([]);
  const current = restored.routes[0];
  expect(current.book.goals).toEqual(book.goals);
  expect(current.book.counter).toBe(undone.book.counter);
  const resumed = valueOf(openSavedBranch(current, BASELINE_BRANCH_ID, getCard));
  expect(resumed.session.state).toEqual(toggled.state);
  const previous = valueOf(viewSavedRevision(current, start.ref));
  expect(previous.landing?.interruptionDetails).toEqual(['記録']);
  const fresh = playBook(resumed, { kind: 'procedure', procedure: 'normal' },
    { source: opening.hand[1].card.instanceId, slot: 0 });
  const landed = valueOf(recordBookLanding(fresh));
  const newHead = valueOf(getBookRevision(landed.book, BASELINE_BRANCH_ID));
  expect(newHead.landing?.interruptionDetails).toEqual([]);
  expect(valueOf(openSavedBranch({ ...current, book: landed.book }, BASELINE_BRANCH_ID, getCard))
    .session.state).toEqual(landed.session.state);
});

it('preserves a locked route while changing warnings and appending to another route, then imports a healthy copy', () => {
  const records = encode(played);
  const key = recordKey('node', route.id, action.session.nodes[0].executable.id);
  const broken = { ...records, [key]: ' { ' };
  const loaded = readLibrary(broken);
  expect(listLibraryRoutes(loaded, deck.deckId, getCard)[0].isLocked).toBe(true);
  const refusal = { ok: false, diagnostic: { code: 'route-edit-unavailable' } };
  expect(renameLibraryItem(loaded, routeTarget, '変更')).toMatchObject(refusal);
  expect(updateLibraryBook(loaded, played.routes[0], book, catalog)).toMatchObject(refusal);
  expect(updateLibraryBook(loaded, loaded.routes[0], route.book, catalog, 'toggle')).toMatchObject(refusal);
  const environment = valueOf(createWarningEnvironment('env', '環境'));
  const setting = selectWarningEnvironment(loaded.decks[0].warnings, environment);
  const changed = updateLibraryWarnings(loaded, { environments: [environment], decks: { [deck.deckId]: setting } });
  expect(changed.decks[0]).toMatchObject({ revision: '2', warnings: setting });
  expect(changed.decks[1]).toBe(loaded.decks[1]);
  const other = { ...route, id: 'other' };
  const added = valueOf(addLibraryRoute(changed, other));
  const after = valueOf(updateLibraryBook(added, other, action.book, catalog));
  expect(after.routes[0].recovery).toBe(loaded.routes[0].recovery);
  expect(encode(after)[key]).toBe(broken[key]);
  const recovered = readLibrary(valueOf(importLibraryRecords(broken, records,
    { [recordKey('route', route.id)]: 'copy' })));
  expect(recovered.routes).toHaveLength(2);
  expect(recovered.routes[1].book).toEqual(book);
  expect(encode(recovered)[key]).toBe(broken[key]);
});

it('requires confirmation and removes the selected locked route or its deck with all its routes', () => {
  const saved = encode(valueOf(addLibraryRoute(played, { ...route, id: 'sibling' })));
  const broken = recordKey('node', route.id, action.session.nodes[0].executable.id);
  const loaded = readLibrary({ ...saved, [broken]: '{' });
  for (const target of [routeTarget, deckTarget]) {
    expect(valueOf(removeLibraryItem(loaded, target, false))).toBe(loaded);
    const removed = valueOf(removeLibraryItem(loaded, target, true));
    const records = encode(removed);
    expect(Object.keys(records).some(key => readRecordKey(key)?.scope === route.id)).toBe(false);
    const checked = readLibrary(records);
    expect(checked.problems).toEqual([]);
    expect(checked.routes.map(row => row.id)).toEqual(target === deckTarget ? [] : ['sibling']);
    expect(checked.decks).toHaveLength(target === deckTarget ? 1 : 2);
    expect(checked.deckVersions).toHaveLength(target === deckTarget ? 0 : 1);
  }
});

it('rejects an import whose merged records exceed the export limit', () => {
  const chunk = 'a'.repeat(MAX_RECORD_BYTES);
  const current = Object.fromEntries(Array.from({ length: MAX_EXPORT_BYTES / MAX_RECORD_BYTES - 1 },
    (_, index) => [String(index), chunk]));
  expect(importLibraryRecords(current, { next: chunk }))
    .toMatchObject({ ok: false, diagnostic: { code: 'export-too-large' } });
  expect(current).not.toHaveProperty('next');
});
