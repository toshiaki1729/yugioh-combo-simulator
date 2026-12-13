import { expect, it } from 'vitest';
import { branchKey } from '../../src/core';
import {
  encodeLibrary, openSavedBranch, readLibrary, recordKey, rejudgeSavedRevision, viewSavedRevision,
  type ReadLibrary,
} from '../../src/library';
import {
  BASELINE_BRANCH_ID, annotateBookBranch, commitBareProcedure, commitBookAction, createRouteBook,
  deleteBookBranch, getBookArchive, getBookRevision, listBookRevisions, openBookBranch, recordBookLanding,
  restoreBookRevision, startActionEdit, startBookFork, undoBookAction, type BookEditor, type RouteBook,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, scene, spellTrap } from '../moves/scene';
import { roundTrip } from './roundTrip';

const { deck, opening, catalog, getCard } = scene();
const initial = valueOf(createRouteBook(deck, opening, catalog));
const refused = { ok: false, diagnostic: { code: 'route-edit-unavailable' } };
const summon = (slot: number) => ({
  kind: 'normal' as const, materials: [], card: opening.hand[0].card.instanceId, destination: monster(slot),
});

function appendSet(editor: BookEditor, position: number) {
  return commitBookAction(editor, session => commitBareProcedure(session, {
    kind: 'spellTrapSet', card: opening.hand[2 + position].card.instanceId,
    destination: spellTrap(position),
  }));
}

function forkAfterSummon(book: RouteBook) {
  const start = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const summoned = valueOf(commitBookAction(start, session => commitBareProcedure(session, summon(0))));
  const baseline = valueOf(recordBookLanding(summoned));
  const fork = valueOf(startBookFork(baseline.book, BASELINE_BRANCH_ID, {
    kind: 'window', nodeId: summoned.session.nodes[0].executable.id,
    windowId: summoned.session.state.window!.id,
  }, catalog, getCard));
  return { baseline, child: valueOf(recordBookLanding(valueOf(appendSet(fork, 0)))) };
}

function save(loaded: ReadLibrary, book: RouteBook) {
  return valueOf(encodeLibrary({ ...loaded, routes: [{ ...loaded.routes[0], book }] }));
}

it.each(['empty head', 'summon'])('refuses a child landing while the restored baseline lacks its %s revision', which => {
  const stopped = valueOf(annotateBookBranch(initial, BASELINE_BRANCH_ID, { kind: 'stop', reason: '' }));
  const resumed = valueOf(annotateBookBranch(stopped, BASELINE_BRANCH_ID, { kind: 'resume' }));
  const { baseline, child } = forkAfterSummon(resumed);
  const openingOnly = { id: BASELINE_BRANCH_ID, revision: initial.heads[BASELINE_BRANCH_ID] };
  const restored = valueOf(restoreBookRevision(child.book, openingOnly));
  const head = valueOf(getBookRevision(restored, BASELINE_BRANCH_ID));
  expect(head.branch.tip).toBeNull();
  const { id, records } = roundTrip(restored, catalog);
  const headKey = recordKey('branch', id, branchKey(head.branch));
  const earlierKey = recordKey('branch', id, branchKey(baseline.ref));
  const [broken, intact] = which === 'empty head' ? [headKey, earlierKey] : [earlierKey, headKey];
  const damaged = ' \r\n{';
  const loaded = readLibrary({ ...records, [broken]: damaged });
  const [route] = loaded.routes;
  expect(loaded.problems).toContainEqual(expect.objectContaining({
    code: 'branch-unavailable', path: ['records', broken],
  }));
  expect(listBookRevisions(route.book, BASELINE_BRANCH_ID)).toMatchObject(refused);
  expect(viewSavedRevision(route, which === 'empty head' ? baseline.ref : head.branch).ok).toBe(true);
  expect(viewSavedRevision(route, openingOnly).ok).toBe(true);
  expect(valueOf(viewSavedRevision(route, child.ref)).actions.flat().every(row => row.ok)).toBe(true);
  const opened = valueOf(openSavedBranch(route, child.ref.id, getCard));
  expect(getBookArchive(opened.book)).toMatchObject({ ok: false, diagnostic: { code: 'archive-unavailable' } });
  const missing = which === 'empty head' ? head.branch : baseline.ref;
  expect(opened.book.revisions[branchKey(missing)]).toBeUndefined();
  expect(opened.session.state).toEqual(child.session.state);
  const control = valueOf(openBookBranch(restored, child.ref.id, catalog, getCard));
  expect(recordBookLanding(control).ok).toBe(true);
  expect(appendSet(control, 1).ok).toBe(true);
  expect(appendSet(opened, 1)).toMatchObject(refused);
  expect(recordBookLanding(opened)).toMatchObject(refused);
  const saved = save(loaded, opened.book);
  expect(saved).toEqual({ ...records, [broken]: damaged });
  expect(saved[broken]).toBe(damaged);
  expect(saved[intact]).toBe(records[intact]);
  expect(opened.book.revisions).toEqual(route.book.revisions);
  const again = readLibrary(saved);
  expect(again.problems).toEqual(loaded.problems);
  const continued = valueOf(openSavedBranch(again.routes[0], child.ref.id, getCard));
  expect(continued.session.state).toEqual(child.session.state);
  expect(valueOf(viewSavedRevision(again.routes[0], child.ref)).landing)
    .toEqual(valueOf(getBookRevision(restored, child.ref)).landing);
  expect(recordBookLanding(continued)).toMatchObject(refused);
  const repaired = readLibrary({ ...saved, [broken]: records[broken] });
  expect(repaired.problems).toEqual([]);
  expect(listBookRevisions(repaired.routes[0].book, BASELINE_BRANCH_ID).ok).toBe(true);
  expect(getBookArchive(repaired.routes[0].book).ok).toBe(true);
  expect(deleteBookBranch(repaired.routes[0].book, child.ref.id).ok).toBe(true);
  expect(deleteBookBranch(continued.book, child.ref.id)).toMatchObject(refused);
  expect(save(again, continued.book)).toEqual(saved);
});

it('retains a damaged child’s nodes through refused baseline append, undo and reload', () => {
  const { baseline, child } = forkAfterSummon(initial);
  const main = valueOf(openBookBranch(child.book, BASELINE_BRANCH_ID, catalog, getCard));
  const appended = valueOf(appendSet(main, 1));
  expect(valueOf(undoBookAction(appended)).session.state).toEqual(baseline.session.state);
  expect(appendSet(appended, 0).ok).toBe(true);
  const { id, records } = roundTrip(appended.book, catalog);
  const childKey = recordKey('branch', id, branchKey(child.ref));
  const damaged = ' {"broken": true} ';
  const loaded = readLibrary({ ...records, [childKey]: damaged });
  const opened = valueOf(openSavedBranch(loaded.routes[0], BASELINE_BRANCH_ID, getCard));
  expect(appendSet(opened, 0)).toMatchObject(refused);
  const resumed = readLibrary(save(loaded, opened.book));
  const reopened = valueOf(openSavedBranch(resumed.routes[0], BASELINE_BRANCH_ID, getCard));
  expect(reopened.session.state).toEqual(appended.session.state);
  expect(undoBookAction(reopened)).toMatchObject(refused);
  const saved = save(resumed, reopened.book);
  expect(saved).toEqual({ ...records, [childKey]: damaged });
  expect(saved[childKey]).toBe(damaged);
  for (const nodeId of child.session.actions.at(-1)!.nodeIds) {
    const key = recordKey('node', id, nodeId);
    expect(saved[key]).toBe(records[key]);
  }
  const reloaded = readLibrary(saved);
  const locked = valueOf(openSavedBranch(reloaded.routes[0], BASELINE_BRANCH_ID, getCard));
  expect(undoBookAction(locked)).toMatchObject(refused);
  expect(locked.session.state).toEqual(appended.session.state);
  const repaired = readLibrary({ ...save(reloaded, reloaded.routes[0].book), [childKey]: records[childKey] });
  expect(repaired.problems).toEqual([]);
  const recovered = valueOf(openSavedBranch(repaired.routes[0], child.ref.id, getCard));
  expect(recovered.session.state).toEqual(child.session.state);
});

it('refuses a shared undo by the normal boundary when intact and by the route lock when damaged', () => {
  const { child } = forkAfterSummon(initial);
  const { id, records } = roundTrip(child.book, catalog);
  const childKey = recordKey('branch', id, branchKey(child.ref));
  for (const [raw, code] of [[records[childKey], 'undo-shared-action'], ['broken', 'route-edit-unavailable']]) {
    const [route] = readLibrary({ ...records, [childKey]: raw }).routes;
    const opened = valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, getCard));
    expect(undoBookAction(opened)).toMatchObject({ ok: false, diagnostic: { code } });
  }
});

it('keeps an unreadable historical view unavailable and refuses to copy the correction suffix', () => {
  const { baseline } = forkAfterSummon(initial);
  const landed = valueOf(recordBookLanding(valueOf(appendSet(baseline, 0))));
  const { id, records } = roundTrip(landed.book, catalog);
  const tip = landed.session.nodes.at(-1)!.executable.id;
  const key = recordKey('node', id, tip);
  const row = JSON.parse(records[key]);
  row.value.historical = null;
  const damaged = ' ' + JSON.stringify(row);
  const loaded = readLibrary({ ...records, [key]: damaged });
  const opened = valueOf(openSavedBranch(loaded.routes[0], BASELINE_BRANCH_ID, getCard));
  expect(opened.session.state).toEqual(landed.session.state);
  expect(opened.book.nodes[tip]?.historical).toBeUndefined();
  expect(getBookArchive(opened.book)).toMatchObject({ ok: false, diagnostic: { code: 'archive-unavailable' } });
  expect(startActionEdit(opened, 0, 'replace')).toMatchObject(refused);
  expect(undoBookAction(opened)).toMatchObject(refused);
  expect(recordBookLanding(opened)).toMatchObject(refused);
  expect(appendSet(opened, 1)).toMatchObject(refused);
  const missing = { ok: false, diagnostic: { code: 'view-unavailable' } };
  const before = valueOf(viewSavedRevision(loaded.routes[0], BASELINE_BRANCH_ID));
  expect(before.actions.flat().at(-1)).toMatchObject(missing);
  expect(rejudgeSavedRevision(loaded.routes[0], BASELINE_BRANCH_ID, catalog)).toMatchObject(missing);
  const saved = save(loaded, opened.book);
  expect(saved).toEqual({ ...records, [key]: damaged });
  const [route] = readLibrary(saved).routes;
  const view = valueOf(viewSavedRevision(route, BASELINE_BRANCH_ID));
  expect(view.actions.flat().slice(0, -1).every(item => item.ok)).toBe(true);
  expect(view.actions.flat().at(-1)).toMatchObject(missing);
  expect(rejudgeSavedRevision(route, BASELINE_BRANCH_ID, catalog)).toMatchObject(missing);
  expect(valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, getCard)).session.state)
    .toEqual(landed.session.state);
});
