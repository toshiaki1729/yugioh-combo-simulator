import { expect, it } from 'vitest';
import { branchKey, getArchivedLanding, matchesRecord, type NodeId } from '../../src/core';
import { createDeckDraft } from '../../src/deck';
import {
  decodeRecord, encodeLibrary, exportLibrary, openSavedBranch, parseLibraryExport, readLibrary,
  recordKey, viewSavedRevision, type Library, type LibraryRecords,
} from '../../src/library';
import {
  BASELINE_BRANCH_ID, commitBareProcedure, commitBookAction, commitPlayerAction, createRouteBook,
  getBookRevision, openBookBranch, recordBookLanding, startBookFork, type BookEditor, type RouteSession,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, scene, spellTrap } from '../moves/scene';

const { deck, opening, catalog, getCard } = scene();
const initial = valueOf(createRouteBook(deck, opening, catalog));
const start = valueOf(openBookBranch(initial, BASELINE_BRANCH_ID, catalog, getCard));
const summoned = valueOf(commitBookAction(start, session => commitBareProcedure(session, {
  kind: 'normal', materials: [], card: opening.hand[0].card.instanceId, destination: monster(0),
})));
const baseline = valueOf(recordBookLanding(summoned));
const firstId = summoned.session.nodes[0].executable.id;
const fork = valueOf(startBookFork(baseline.book, BASELINE_BRANCH_ID, {
  kind: 'window', nodeId: firstId, windowId: summoned.session.state.window!.id,
}, catalog, getCard));

function appendSet(editor: BookEditor, position: number) {
  return commitBookAction(editor, session => commitBareProcedure(session, {
    kind: 'spellTrapSet', card: opening.hand[2 + position].card.instanceId,
    destination: spellTrap(position),
  }));
}

const refused = { ok: false, diagnostic: { code: 'route-edit-unavailable' } };
const child = valueOf(recordBookLanding(valueOf(appendSet(fork, 0))));
const tip = child.session.nodes.at(-1)!.executable.id;
const draft = { ...createDeckDraft(deck.deckId), partialMainSize: NaN, revision: 3,
  kindSlots: [{ kind: 'spellTrap' as const, copies: -1.5 }],
  entries: { main: [{ konamiId: 90001, copies: 99 }], extra: [], side: [] } };
const header = { draft, revision: '4', name: '試験', warnings: {
  environmentId: 'env', additions: [90002], removals: [90001],
} };
const otherDeck = { ...deck, deckId: 'other' };
const otherBook = valueOf(createRouteBook(otherDeck, {
  ...opening, deck: { ...opening.deck, deckId: otherDeck.deckId },
}, catalog));
const route = { id: 'main', title: '試験', book: child.book, catalog };
const library = {
  decks: [header, { ...header, draft: createDeckDraft(otherDeck.deckId) }],
  environments: [{ id: 'env', revision: 1, cardIds: [90001], name: '環境' }],
  routes: [route, { ...route, id: 'same-deck', book: initial },
    { ...route, id: 'other', book: otherBook }],
};
const records = valueOf(encodeLibrary(library));
const metadata = { appVersion: 'test', exportedAt: '2026-12-13T00:00:00Z' };
const keyOf = (id: NodeId) => recordKey('node', route.id, id);
const childKey = recordKey('branch', route.id, branchKey(child.ref));
const baselineKey = recordKey('branch', route.id, branchKey(baseline.ref));

function reload(value: Library) {
  const encoded = valueOf(encodeLibrary(value));
  return valueOf(parseLibraryExport(valueOf(exportLibrary(encoded, metadata)))).records;
}

function withDamage(key: string, raw: string) {
  const saved = readLibrary({ ...records, [key]: raw });
  expect(saved.problems.some(problem => problem.path.includes(key))).toBe(true);
  expect(saved.problems.every(problem => problem.reason.length > 0)).toBe(true);
  const renamed = saved.routes.map(row => row.id === 'other' ? { ...row, title: '変更後' } : row);
  const after = reload({ ...saved, routes: renamed });
  expect(after[key]).toBe(raw);
  const restored = readLibrary(after);
  expect(restored.routes.find(row => row.id === 'other')).toMatchObject({ title: '変更後', book: otherBook });
  return restored;
}

it('writes a negative-zero monster slot as a number and keeps special draft numbers', () => {
  const played = valueOf(commitBookAction(start, session => commitBareProcedure(session, {
    kind: 'normal', materials: [], card: opening.hand[0].card.instanceId, destination: monster(-0),
  })));
  const book = valueOf(recordBookLanding(played)).book;
  const kindSlots = [-0, NaN, Infinity, -Infinity].map(copies => ({ kind: 'monster' as const, copies }));
  const deck = { ...header, draft: { ...draft, kindSlots } };
  const after = reload({ ...library, decks: [deck], routes: [{ ...route, book }] });
  const restored = readLibrary(after);
  expect(restored.problems).toEqual([]);
  expect(restored.decks).toEqual([deck]);
  expect(matchesRecord(restored.routes[0].book, book)).toBe(true);
  const opened = valueOf(openSavedBranch(restored.routes[0], BASELINE_BRANCH_ID, getCard));
  expect(matchesRecord(opened.session.state, played.session.state)).toBe(true);
});

it('preserves invalid drafts, warning overrides, version IDs and shared immutable decks', () => {
  const saved = readLibrary(Object.fromEntries(Object.entries(records).reverse()));
  expect(saved.problems).toEqual([]);
  expect(saved.decks).toContainEqual(header);
  expect(saved.environments).toEqual(library.environments);
  expect(saved.deckVersions).toHaveLength(2);
  for (const [key, raw] of Object.entries(records)) {
    const row = valueOf(decodeRecord(key, raw));
    expect(row.recordVersion).toBe('1');
    expect(row.id).toBeTruthy();
    expect(row.revision).toBeTruthy();
    expect(decodeRecord(key, JSON.stringify({ ...JSON.parse(raw), recordVersion: '2' })).ok).toBe(false);
  }
  const altered = { ...deck, mainTotal: deck.mainTotal + 1 };
  expect(encodeLibrary({ ...library, deckVersions: [altered] })).toMatchObject({
    ok: false, diagnostic: { code: 'duplicate-id' },
  });
});

it('isolates a damaged environment from decks, and a damaged deck or version from unrelated routes', () => {
  const missing = withDamage(recordKey('environment', 'env'), ' {');
  expect(missing.environments).toEqual([]);
  expect(missing.decks).toHaveLength(2);
  expect(missing.problems.filter(row => row.code === 'environment-unavailable')).toHaveLength(2);
  expect(missing.routes).toHaveLength(3);
  const broken = withDamage(recordKey('deck', deck.deckId), 'null');
  expect(broken.decks).toHaveLength(1);
  expect(broken.routes.map(row => row.id)).toEqual(['other']);
  expect(broken.problems.filter(row => row.code === 'deck-unavailable')).toHaveLength(2);
  const version = withDamage(recordKey('deckVersion', deck.deckId, deck.revision), '[]');
  expect(version.decks).toHaveLength(2);
  expect(version.routes.map(row => row.id)).toEqual(['other']);
  expect(version.problems.filter(row => row.code === 'version-unavailable')).toHaveLength(2);
});

it('isolates a damaged route header or pinned card from other routes on the same deck', () => {
  const key = recordKey('route', route.id);
  const raw = JSON.parse(records[key]);
  raw.value.counter = 'broken';
  const missing = withDamage(key, JSON.stringify(raw));
  expect(missing.routes.map(row => row.id).sort()).toEqual(['other', 'same-deck']);
  const card = withDamage(recordKey('card', route.id, '90001'), '{}');
  expect(card.routes).toHaveLength(3);
  const main = card.routes.find(row => row.id === route.id)!;
  expect(viewSavedRevision(main, child.ref).ok).toBe(true);
  expect(openSavedBranch(main, child.ref.id, getCard)).toMatchObject({
    ok: false, diagnostic: { code: 'card-unavailable' },
  });
  expect(openSavedBranch(card.routes.find(row => row.id === 'same-deck')!, BASELINE_BRANCH_ID, getCard).ok).toBe(true);
});

it.each([childKey, baselineKey])('isolates unreadable revision %s and keeps the other branch read-only', key => {
  const raw = JSON.parse(records[key]);
  raw.value.actions = [null];
  const damaged = JSON.stringify(raw);
  const saved = withDamage(key, damaged);
  const main = saved.routes.find(row => row.id === route.id)!;
  const [bad, healthy] = key === childKey ? [child, baseline] : [baseline, child];
  expect(saved.problems).toContainEqual(expect.objectContaining({ code: 'branch-unavailable' }));
  expect(openSavedBranch(main, bad.ref.id, getCard).ok).toBe(false);
  expect(viewSavedRevision(main, bad.ref).ok).toBe(false);
  const opened = valueOf(openSavedBranch(main, healthy.ref.id, getCard));
  expect(opened.session.state).toEqual(healthy.session.state);
  expect(appendSet(healthy, 1).ok).toBe(true);
  expect(appendSet(opened, 1)).toMatchObject(refused);
  expect(recordBookLanding(opened)).toMatchObject(refused);
  const after = reload(saved);
  expect(after[key]).toBe(damaged);
  const again = readLibrary(after).routes.find(row => row.id === route.id)!;
  expect(valueOf(openSavedBranch(again, healthy.ref.id, getCard)).session.state).toEqual(healthy.session.state);
});

it('preserves a broken executable byte for byte through sibling replay, refused edits and two reloads', () => {
  const sibling = valueOf(startBookFork(child.book, BASELINE_BRANCH_ID, {
    kind: 'window', nodeId: firstId, windowId: summoned.session.state.window!.id,
  }, catalog, getCard));
  const before = reload({ ...library, routes: [{ ...route, book: sibling.book }] });
  const key = keyOf(tip);
  const original = JSON.parse(before[key]);
  original.value.executable.lifecycle = { kind: 'broken' };
  const damaged = ' \r\n' + JSON.stringify(original, null, 2) + '\t ';
  const loaded = readLibrary({ ...before, [key]: damaged });
  const main = loaded.routes.find(row => row.id === route.id)!;
  expect(loaded.problems.filter(row => row.code === 'replay-unavailable')).toHaveLength(1);
  expect(openSavedBranch(main, child.ref.id, getCard)).toMatchObject({
    ok: false, diagnostic: { code: 'replay-unavailable' },
  });
  const read = valueOf(viewSavedRevision(main, child.ref));
  const historical = valueOf(read.actions.flat().at(-1)!);
  expect(historical.judgment.finding.reason).toBe(child.book.nodes[tip].historical.judgment.finding.reason);
  expect(historical.judgment.finding.reason).toBeTruthy();
  const { branch, landing } = valueOf(getBookRevision(child.book, child.ref));
  expect(landing).toBeDefined();
  expect(getArchivedLanding(historical, { ...branch, tip })).toEqual(landing);
  const replayed = valueOf(openSavedBranch(main, sibling.ref.id, getCard));
  expect(replayed.session.state).toEqual(sibling.session.state);
  expect(recordBookLanding(valueOf(appendSet(sibling, 1))).ok).toBe(true);
  expect(appendSet(replayed, 1)).toMatchObject(refused);
  expect(recordBookLanding(replayed)).toMatchObject(refused);
  const after = reload(loaded);
  expect(Buffer.from(after[key])).toEqual(Buffer.from(damaged));
  const restored = readLibrary(after);
  const again = restored.routes.find(row => row.id === route.id)!;
  expect(valueOf(viewSavedRevision(again, child.ref))).toEqual(read);
  expect(after[baselineKey]).toBeDefined();
  expect(JSON.parse(after[baselineKey])).toEqual(JSON.parse(before[baselineKey]));
  const opened = valueOf(openSavedBranch(again, sibling.ref.id, getCard));
  expect(opened.session.actions).toEqual(sibling.session.actions);
  expect(opened.session.state).toEqual(sibling.session.state);
  expect(reload(restored)[key]).toBe(damaged);
});

it('keeps replay and the remaining views when only a shared historical part fails', () => {
  const key = keyOf(firstId);
  const row = JSON.parse(records[key]);
  row.value.historical.judgment = null;
  const saved = withDamage(key, JSON.stringify(row));
  const main = saved.routes.find(entry => entry.id === route.id)!;
  for (const editor of [baseline, child]) {
    expect(valueOf(openSavedBranch(main, editor.ref.id, getCard)).session.state).toEqual(editor.session.state);
    const history = valueOf(viewSavedRevision(main, editor.ref));
    expect(history.actions[0][0]).toMatchObject({ ok: false, diagnostic: { code: 'view-unavailable' } });
    expect(history.actions.flat().slice(1).every(item => item.ok)).toBe(true);
    expect(history.landing).toEqual(editor.session.nodes.at(-1)!.historical.landing);
  }
});

it('lists every branch using a broken step and keeps a different choice replayable but read-only', () => {
  const missing: LibraryRecords = { ...records, [keyOf(firstId)]: 'broken' };
  expect(readLibrary(missing).problems.filter(row => row.code === 'replay-unavailable')).toHaveLength(2);
  function choose(optionKey: string) {
    return (session: RouteSession) => commitPlayerAction(session, [({ nextId }) => ({
      lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
      clauses: [{ clauseKey: 'select', phase: 'procedure', status: 'applied', operations: [],
        choices: [{ kind: 'option', choiceKey: 'which', optionKey }] }], summary: optionKey, checked: optionKey,
    })]);
  }
  const first = valueOf(commitBookAction(start, choose('first')));
  const origin = first.session.nodes[0].executable.id;
  const choice = valueOf(startBookFork(first.book, first.ref.id, { kind: 'choice', nodeId: origin,
    clauseKey: 'select', choiceKey: 'which', replace: choose('second') }, catalog, getCard));
  const encoded = reload({ ...library, routes: [{ ...route, book: choice.book }] });
  const loaded = readLibrary({ ...encoded, [keyOf(origin)]: 'broken' });
  expect(loaded.problems.filter(row => row.code === 'replay-unavailable')).toHaveLength(1);
  const alternative = valueOf(openSavedBranch(loaded.routes[0], choice.ref.id, getCard));
  expect(alternative.session.state).toEqual(choice.session.state);
  expect(appendSet(choice, 0).ok).toBe(true);
  expect(appendSet(alternative, 0)).toMatchObject(refused);
  expect(reload(loaded)[keyOf(origin)]).toBe('broken');
});
