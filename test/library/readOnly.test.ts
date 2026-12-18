import { expect, it } from 'vitest';
import {
  applyLibraryImport, deleteLibraryRoute, editLibraryRoute, encodeLibrary, exportLibrary,
  openSavedBranch, parseLibraryExport, previewLibraryImport, readLibrary, readRecordKey, recordKey,
  type Library, type LibraryRecords, type LibraryRoute,
} from '../../src/library';
import {
  annotateBookBranch, commitBareProcedure, commitBookAction, recordBookLanding, startBookFork,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene, spellTrap } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { roundTrip } from './roundTrip';

const session = scene();
const { catalog, getCard, opening } = session;
const baseline = valueOf(recordBookLanding(playBook(fromSession(session),
  { kind: 'procedure', procedure: 'normal' }, { source: opening.hand[0].card.instanceId, slot: 0 })));
const fork = valueOf(startBookFork(baseline.book, baseline.ref.id, {
  kind: 'window', nodeId: baseline.session.nodes[0].executable.id, windowId: baseline.session.state.window!.id,
}, catalog, getCard));
const child = valueOf(recordBookLanding(playBook(fork,
  { kind: 'procedure', procedure: 'spellTrapSet' }, { source: opening.hand[2].card.instanceId, slot: 0 })));
const annotated = valueOf(annotateBookBranch(child.book, child.ref.id, { kind: 'breakdown', text: '  test\n' }));
const { id, records, text } = roundTrip(annotated, catalog);
const header = recordKey('route', id);
const nodeKey = recordKey('node', id, child.session.nodes.at(-1)!.executable.id);
const broken = JSON.parse(records[nodeKey]);
broken.value.executable.lifecycle = null;
// 項目の並びや空白を変えても、読み直したときに記録を組み立て直さない。
const damaged = Object.fromEntries(Object.entries(records).map(([key, raw]) => {
  if (readRecordKey(key)?.scope !== id) return [key, raw];
  const record = key === nodeKey ? broken : JSON.parse(raw);
  return [key, ' \r\n' + JSON.stringify(Object.fromEntries(Object.entries(record).reverse()), null, 2) + '\t'];
}));

function routeRecords(saved: LibraryRecords, routeId: string) {
  return Object.fromEntries(Object.entries(saved).filter(([key]) => readRecordKey(key)?.scope === routeId));
}

function exportRecords(library: Library) {
  const encoded = valueOf(encodeLibrary(library));
  const backup = valueOf(exportLibrary(encoded, { appVersion: 'test', exportedAt: '2026-12-13T00:00:00Z' }));
  return valueOf(parseLibraryExport(backup)).records;
}

function appendSet(route: LibraryRoute) {
  return editLibraryRoute(route, current => {
    const opened = valueOf(openSavedBranch(current, baseline.ref.id, getCard));
    const added = valueOf(commitBookAction(opened, state => commitBareProcedure(state, {
      kind: 'spellTrapSet', card: opening.hand[3].card.instanceId, destination: spellTrap(1),
    })));
    return { ok: true, value: { ...current, book: added.book } };
  });
}

function checkEditAndReload(library: Library, target: LibraryRoute) {
  const edited = valueOf(appendSet(target));
  expect(edited.book.saveRevision).not.toBe(target.book.saveRevision);
  let current: Library = { ...library, routes: library.routes.map(row => row === target ? edited : row) };
  const expected = valueOf(openSavedBranch(edited, baseline.ref.id, getCard));
  expect(expected.session.actions).toHaveLength(baseline.session.actions.length + 1);
  for (let i = 0; i < 2; i++) {
    const saved = exportRecords(current);
    expect(routeRecords(saved, id)).toEqual(routeRecords(damaged, id));
    const loaded = readLibrary(saved);
    const original = loaded.routes.find(row => row.id === id)!;
    expect(appendSet(original)).toMatchObject({ ok: false, diagnostic: { code: 'route-edit-unavailable' } });
    expect(valueOf(openSavedBranch(original, baseline.ref.id, getCard)).session.state).toEqual(baseline.session.state);
    const other = loaded.routes.find(row => row.id === target.id)!;
    const reopened = valueOf(openSavedBranch(other, baseline.ref.id, getCard));
    expect(reopened.session.actions).toEqual(expected.session.actions);
    expect(reopened.session.state).toEqual(expected.session.state);
    current = loaded;
  }
}

it('keeps every locked route record byte for byte through another route’s append and two export reloads', () => {
  const intact = readLibrary(records);
  const other = { ...intact.routes[0], id: 'other' };
  const both = valueOf(encodeLibrary({ ...intact, routes: [intact.routes[0], other] }));
  const loaded = readLibrary({ ...both, ...damaged });
  checkEditAndReload(loaded, loaded.routes.find(row => row.id === other.id)!);
});

it('imports a healthy backup as an editable copy without changing the locked original', () => {
  const incoming = valueOf(parseLibraryExport(text)).records;
  expect(previewLibraryImport(damaged, incoming).find(row => row.key === header))
    .toMatchObject({ status: 'conflict' });
  const merged = valueOf(applyLibraryImport(damaged, incoming, { [header]: 'copy' }));
  expect(routeRecords(merged, id)).toEqual(routeRecords(damaged, id));
  const loaded = readLibrary(merged);
  expect(loaded.routes).toHaveLength(2);
  const copy = loaded.routes.find(row => row.id !== id)!;
  expect(copy.book).toEqual(annotated);
  expect(valueOf(openSavedBranch(copy, child.ref.id, getCard)).session.state).toEqual(child.session.state);
  checkEditAndReload(loaded, copy);
});

it('deletes an entire locked route including its preserved records and keeps the shared deck and copy', () => {
  const merged = valueOf(applyLibraryImport(damaged, records, { [header]: 'copy' }));
  const loaded = readLibrary(merged);
  const copy = loaded.routes.find(row => row.id !== id)!;
  const after = exportRecords(deleteLibraryRoute(loaded, id));
  expect(routeRecords(after, id)).toEqual({});
  expect(routeRecords(after, copy.id)).toEqual(routeRecords(merged, copy.id));
  const restored = readLibrary(after);
  expect(restored.problems).toEqual([]);
  expect(restored.deckVersions).toEqual(loaded.deckVersions);
  expect(restored.routes).toEqual([copy]);
});
