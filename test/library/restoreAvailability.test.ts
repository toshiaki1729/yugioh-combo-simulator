import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { branchKey, createRouteArchive, getArchivedLanding } from '../../src/core';
import { createDeckDraft, setPartialMainSize } from '../../src/deck';
import {
  addLibraryRoute, createLibraryDeck, encodeLibrary, openSavedBranch, readLibrary,
  updateLibraryBook, updateLibraryDeck,
} from '../../src/library';
import {
  annotateBookBranch, BASELINE_BRANCH_ID, commitDecisionFork, compareBookBranch,
  getBookArchive, getBookRevision, recordBookLanding, restoreBookRevision, startDecisionFork,
  undoBookAction, type BookEditor, type BookRevision, type RouteBook,
} from '../../src/moves';
import { toggleOpeningUse } from '../../src/opening';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { catalog as zoodiacCatalog } from '../fixtures/routes/zoodiacScenario';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { definition, withEffects } from '../moves/draftScene';
import { play } from '../moves/routeChoices';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { activateResponse, openFixtureBook, playBook } from '../moves/windowForkScene';
import { makeDrawHold } from './drawHold';
import { roundTrip } from './roundTrip';

const baseline = BASELINE_BRANCH_ID;
const trapIndex = 3;

const note = { kind: 'breakdown', text: '復元後の内訳' } as const;

async function prepareRestore(reserved: number[], toggle: number, annotateBeforeSave = false) {
  const session = withEffects(scene(undefined, undefined, reserved),
    definition([], { konamiId: 90003, domain: 'spellTrap' }));
  const { deck, opening, catalog, getCard } = session;
  const played = playBook(fromSession(session), { kind: 'procedure', procedure: 'normal' },
    { source: opening.hand[0].card.instanceId, slot: 0 });
  const landed = valueOf(recordBookLanding(played));
  const book = valueOf(annotateBookBranch(landed.book, baseline,
    { kind: 'breakdown', text: '元の内訳' }));
  const route = { id: opening.id, title: '初手', book, catalog };
  const draft = createDeckDraft(deck.deckId);
  const initial = valueOf(addLibraryRoute(
    valueOf(createLibraryDeck(readLibrary({}), draft, '試験')), route));
  const active = valueOf(openSavedBranch(route, baseline, getCard));
  const undone = valueOf(undoBookAction(active));
  expect(undone.session.actions).toHaveLength(0);
  const empty = valueOf(updateLibraryBook(initial, route, undone.book, catalog));
  const toggled = valueOf(toggleOpeningUse(undone.book.opening, toggle));
  const changed = valueOf(updateLibraryBook(empty, empty.routes[0],
    { ...undone.book, opening: toggled.opening }, catalog, 'toggle'));
  const edited = valueOf(updateLibraryDeck(changed, setPartialMainSize(draft, 55)));
  const factory = new IDBFactory();
  const connect = () => createIndexedDbStore('restore', factory);
  const store = connect();
  const selection = { deckId: deck.deckId, routeId: route.id, branchId: baseline };
  const saved = await store.commit(null, 'tab', await store.read(null, 'tab'),
    valueOf(encodeLibrary(edited)), selection, 'seed');
  const library = readLibrary(saved.records);
  expect(library.problems).toEqual([]);
  const current = library.routes[0];
  const source = structuredClone(valueOf(getBookRevision(current.book, active.ref)));
  const before = structuredClone(current.book);
  const restored = restoreBookRevision(current.book, active.ref);
  const candidate = restored.ok && annotateBeforeSave
    ? annotateBookBranch(restored.value, baseline, note) : restored;
  // 手元のカタログに効果がなくても、復元には元のルートに固定した定義を使う。
  const supplied = annotateBeforeSave ? scene().catalog : current.catalog;
  const result = candidate.ok
    ? updateLibraryBook(library, current, candidate.value, supplied) : candidate;
  expect(current.book).toEqual(before);
  if (result.ok) {
    await store.commit(null, 'tab', saved, valueOf(encodeLibrary(result.value)), selection, 'restore');
  }
  await store.close();
  const reopened = connect();
  const after = await reopened.read(null, 'tab');
  await reopened.close();
  return { result, before, saved, after, source, getCard, deck, pinned: current.catalog };
}

function expectArchive(book: RouteBook, expected: BookRevision[]) {
  const reversed = Object.fromEntries(Object.entries(book.revisions).reverse());
  for (const revisions of [book.revisions, reversed]) {
    const archive = valueOf(getBookArchive({ ...book, revisions }));
    const [anchor, ...others] = archive.branches;
    const rebuilt = valueOf(createRouteArchive(anchor, archive, others.reverse()));
    for (const record of [archive, rebuilt]) {
      const read = readSaved(record);
      expect(read.index.nodeIds).toHaveLength(Object.keys(book.nodes).length);
      const branches = read.branches.map(row => valueOf(row));
      for (const { branch, landing } of expected) {
        const target = branches.find(row => branchKey(row) === branchKey(branch))!;
        expect(target.tip).toBe(branch.tip);
        const view = valueOf(read.nodes[read.index.nodeIds.indexOf(target.tip)].historical);
        expect(getArchivedLanding(view, target)).toEqual(landing);
      }
    }
  }
}

it.each([
  { use: 'available', annotation: 'after reopening' },
  { use: 'reserved', annotation: 'after reopening' },
  { use: 'available', annotation: 'before publication' },
  { use: 'reserved', annotation: 'before publication' },
])('publishes a restored $use hand through the pure library and archive with annotation $annotation',
  async ({ use, annotation }) => {
    const together = annotation === 'before publication';
    const { result, before, after, source, getCard, deck, pinned } = await prepareRestore(
      use === 'reserved' ? [] : [trapIndex], trapIndex, together);
    expect(result.ok).toBe(true);
    const reopened = readLibrary(after.records);
    expect(reopened.problems).toEqual([]);
    const [route] = reopened.routes;
    const { book } = route;
    expect(book.deck).toEqual(deck);
    expect(route.catalog).toEqual(pinned);
    expect(book.opening).toEqual(before.opening);
    expect(book.opening.hand[trapIndex].use).toBe(use);
    expect(book.nodes).toEqual(before.nodes);
    expect(valueOf(getBookRevision(book, source.branch))).toEqual(source);
    const current = valueOf(getBookRevision(book, baseline));
    const restored = together ? valueOf(getBookRevision(book, {
      id: baseline, revision: current.branch.previousRevision!,
    })) : current;
    expect(restored.change.kind).toBe('restore');
    expect(restored.branch.revision).not.toBe(source.branch.revision);
    expect(restored.branch.revision).not.toBe(before.heads[baseline]);
    expect(restored.actions).toEqual(source.actions);
    expect(restored.branch).toEqual({ ...source.branch, revision: restored.branch.revision,
      previousRevision: before.heads[baseline] });
    expect(restored.landing?.baseline).toEqual(source.landing?.baseline);
    expect(restored.landing?.parent).toEqual(source.landing?.parent);
    const replay = valueOf(openSavedBranch(route, baseline, getCard));
    const fresh = valueOf(getBookRevision(valueOf(recordBookLanding(replay)).book, baseline));
    expect(restored.landing?.cards).toEqual(fresh.landing?.cards);
    expect(restored.landingFacts).toEqual(fresh.landingFacts);
    expect(restored.landingFacts?.effects).toHaveLength(use === 'reserved' ? 0 : 1);
    expect(source.landingFacts?.effects).toHaveLength(use === 'reserved' ? 1 : 0);
    expectArchive(book, [source, restored]);

    const edited = together ? reopened : valueOf(updateLibraryBook(reopened, route,
      valueOf(annotateBookBranch(book, baseline, note)), route.catalog));
    const saved = readLibrary(valueOf(encodeLibrary(edited)));
    expect(saved.problems).toEqual([]);
    const updated = saved.routes[0];
    const head = valueOf(getBookRevision(updated.book, baseline));
    expect(head.change.kind).toBe('revision');
    expect(head.branch.tip).toBe(restored.branch.tip);
    expect(head.landing?.cards).toEqual(fresh.landing?.cards);
    expect(head.landingFacts).toEqual(fresh.landingFacts);
    const parent = valueOf(openSavedBranch(updated, baseline, getCard));
    const fork = valueOf(startDecisionFork(parent, 0));
    const alternate = play(fork.session, { kind: 'procedure', procedure: 'spellTrapSet' },
      { source: book.opening.hand[2].card.instanceId, slot: 0 });
    const landed = valueOf(recordBookLanding(valueOf(commitDecisionFork(fork, alternate))));
    const comparison = valueOf(compareBookBranch(landed.book, landed.ref));
    expect(comparison.baseline).toEqual({ ...parent.ref, tip: restored.branch.tip });
    expect(comparison.interruptions.before).toBe('復元後の内訳');
    expect(comparison.hand?.reserved).toEqual({ added: [], removed: [] });
    for (const side of ['before', 'after'] as const) {
      expect(comparison.followUps[side]?.unusedEffects).toHaveLength(use === 'reserved' ? 0 : 1);
    }
    expect(valueOf(getBookRevision(landed.book, source.branch))).toEqual(source);
    expect(valueOf(getBookRevision(landed.book, restored.branch))).toEqual(restored);
    expectArchive(landed.book, [source, restored, head]);
  });

it('refuses to publish a restore that consumes a reserved card and leaves IndexedDB unchanged',
  async () => {
    const { result, saved, after } = await prepareRestore([], 0);
    expect(result).toMatchObject({ ok: false, diagnostic: { code: 'reserved-hand-choice' } });
    expect(after).toEqual(saved);
  });

it.each(['opening only', 'held draw'])('publishes the playable prefix of a restore with %s', kind => {
  const { session, held, sent } = makeDrawHold();
  const empty = fromSession(session);
  const source = kind === 'held draw' ? held : empty;
  const before = kind === 'held draw'
    ? valueOf(restoreBookRevision(held.book, sent.ref))
    : valueOf(annotateBookBranch(empty.book, baseline, { kind: 'stop' }));
  const current = readLibrary(roundTrip(before, session.catalog).records);
  const [route] = current.routes;
  const next = valueOf(restoreBookRevision(route.book, source.ref));
  const saved = valueOf(updateLibraryBook(current, route, next, route.catalog));
  const reopened = readLibrary(valueOf(encodeLibrary(saved)));
  expect(reopened.problems).toEqual([]);
  const actual = valueOf(openSavedBranch(reopened.routes[0], baseline, session.getCard));
  expect(actual.session.state).toEqual(source.session.state);
  expect(actual.session.actions).toEqual(source.session.actions);
  expect(actual.repair).toEqual(source.repair);
  expect(actual.book.nodes).toEqual(before.nodes);
  expect(valueOf(getBookRevision(actual.book, baseline)).actions)
    .toEqual(valueOf(getBookRevision(source.book, source.ref)).actions);
});

it('preserves a restored nested reply’s mark, notes and both pins after the parent heads advance', () => {
  function respond(editor: BookEditor) {
    const ash = activateResponse(editor, 'node:send', 12950);
    const resolution = { kind: 'resolution' } as const;
    return valueOf(recordBookLanding(playBook(playBook(ash, resolution), resolution)));
  }
  const start = openFixtureBook(buildZoodiacSuenRoute(), zoodiacCatalog);
  const original = valueOf(recordBookLanding(start));
  const parent = respond(original);
  const child = respond(parent);
  const { id } = child.ref;
  const noted = valueOf(annotateBookBranch(child.book, id, { kind: 'breakdown', text: '元の内訳' }));
  const marked = valueOf(annotateBookBranch(noted, id, { kind: 'mark', marked: true }));
  const source = valueOf(getBookRevision(marked, id));
  expect(source.markedCard).toBe(12950);
  expect(source.landing?.baseline).toMatchObject(original.ref);
  expect(source.landing?.parent).toMatchObject(parent.ref);
  const cleared = valueOf(annotateBookBranch(marked, id, { kind: 'mark', marked: false }));
  const revised = valueOf(annotateBookBranch(cleared, baseline, note));
  const book = valueOf(annotateBookBranch(revised, parent.ref.id, note));
  const route = { id: book.opening.id, title: '初手', book, catalog: zoodiacCatalog };
  const initial = valueOf(createLibraryDeck(readLibrary({}), createDeckDraft(book.deck.deckId), '試験'));
  const current = valueOf(addLibraryRoute(initial, route));
  const candidate = valueOf(restoreBookRevision(book, source.branch));
  const saved = valueOf(updateLibraryBook(current, route, candidate, route.catalog));
  const reopened = readLibrary(valueOf(encodeLibrary(saved)));
  expect(reopened.problems).toEqual([]);
  const restored = reopened.routes[0].book;
  const head = valueOf(getBookRevision(restored, id));
  expect(head.landing).toEqual(source.landing);
  expect(head.landingFacts).toEqual(source.landingFacts);
  expect(head.markedCard).toBe(source.markedCard);
  expect(head.branch.criticalWindows).toEqual(source.branch.criticalWindows);
  expect(head.branch.notes).toEqual(source.branch.notes);
  expect(head.parent).toEqual(source.parent);
  expect(restored.nodes).toEqual(book.nodes);
  for (const row of Object.values(book.revisions)) {
    expect(valueOf(getBookRevision(restored, row.branch))).toEqual(row);
  }
});
