import { expect, it } from 'vitest';
import { branchKey, type DecodeResult } from '../../src/core';
import {
  encodeLibrary, exportLibrary, openSavedBranch, parseLibraryExport, readLibrary, recordKey,
  renameLibraryRoute, replaceLibraryOpening, viewSavedRevision, type LibraryRecords, type LibraryRoute,
} from '../../src/library';
import {
  addBookRevision, annotateBookBranch, commitBareProcedure, commitBookAction, createRouteBook,
  deleteBookBranch,
  editRouteGoals, forkTriggerOrder, getBookArchive, listBookChoices, listBookResponsePoints,
  listBookRevisions, openBookBranch,
  previewBookDeletion, recordBookLanding, renameBookBranch, restoreBookRevision, saveRouteGoals,
  startActionEdit, startBookFork, startChoiceForkDraft, startDecisionFork, startWindowForkDraft,
  undoBookAction, type BookEditor,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { inspectAction, orderTriggers, requestOtherTriggers } from '../moves/chainScene';
import { clause, definition, hand, select, withEffects } from '../moves/draftScene';
import { scene, spellTrap } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { activateResponse, playBook } from '../moves/windowForkScene';
import { roundTrip } from './roundTrip';

const responseId = 90006;
const trigger = definition([clause('choose', { kind: 'choose' }, {
  phase: 'resolution', choices: [{ kind: 'option', key: 'mode', optionKeys: ['one', 'two'],
    optionLabels: { one: '一方', two: '他方' } }],
})], { timing: { opportunity: 'trigger', phases: ['main1'] } });
const response = definition([clause('discard', { kind: 'move', cause: 'cost', reason: 'discard',
  to: 'graveyard', selector: { ...hand, relation: 'effectSource' } })],
  { konamiId: responseId, timing: { opportunity: 'response', phases: ['main1'] } });
const start = fromSession(withEffects(scene(), trigger, response));
const { catalog, getCard, opening } = start.session;

function setCard(editor: BookEditor, slot: number) {
  return commitBookAction(editor, session => commitBareProcedure(session, {
    kind: 'spellTrapSet', card: opening.hand[2 + slot].card.instanceId, destination: spellTrap(slot),
  }));
}

function makeBook() {
  const [source, other] = opening.hand.map(item => item.card.instanceId);
  const summoned = valueOf(commitBookAction(start, session => {
    const action = inspectAction(session, { kind: 'procedure', procedure: 'normal' },
      question => select(question.kind === 'source' ? source : 'monster/self/0'));
    const reviewed = requestOtherTriggers(session, action);
    return { ok: true, value: orderTriggers(session, reviewed, source, other) };
  }));
  const first = playBook(summoned, { kind: 'activation' });
  const second = playBook(first, { kind: 'activation' });
  const options = { mode: 'one' };
  const top = playBook(second, { kind: 'resolution' }, { options });
  const closed = playBook(top, { kind: 'resolution' }, { options });
  const { nodeId, windowId } = valueOf(listBookResponsePoints(closed)).at(-1)!;
  const window = { kind: 'window', nodeId, windowId } as const;
  const child = valueOf(startBookFork(closed.book, closed.ref.id, window, catalog, getCard));
  const grandchild = activateResponse(child, nodeId, responseId);
  // 孫の版が読めないときも、同じ窓から分かれたひ孫が取り残されないことを確かめる。
  const descendant = valueOf(startBookFork(grandchild.book, grandchild.ref.id, window, catalog, getCard));
  const stopped = valueOf(annotateBookBranch(descendant.book, descendant.ref.id, { kind: 'stop' }));
  const revised = valueOf(addBookRevision(stopped, closed.ref.id));
  const baseline = valueOf(openBookBranch(revised, closed.ref.id, catalog, getCard));
  const editor = valueOf(recordBookLanding(valueOf(setCard(baseline, 0))));
  const point = valueOf(listBookResponsePoints(editor)).at(-1)!;
  const choice = valueOf(listBookChoices(editor, closed.session.nodes.at(-2)!.executable.id))[0];
  const { records, id } = roundTrip(editor.book, catalog);
  return { records, id, editor, point, choice, child, grandchild, descendant, old: closed.ref };
}

const { records, id, editor, point, choice, child, grandchild, descendant, old } = makeBook();
const grandchildKey = recordKey('branch', id, branchKey(grandchild.ref));
const responseNode = grandchild.session.nodes.at(-1)!.executable.id;
const nodeKey = recordKey('node', id, responseNode);
const cardKey = recordKey('card', id, String(responseId));

function damagePart(part: 'executable' | 'historical') {
  const row = JSON.parse(records[nodeKey]);
  row.value[part] = null;
  return '  ' + JSON.stringify(row) + '\r\n';
}

const damageKinds = [
  { damage: 'branch revision', key: grandchildKey, raw: ' { ' },
  { damage: 'node executable', key: nodeKey, raw: damagePart('executable') },
  { damage: 'node historical', key: nodeKey, raw: damagePart('historical') },
  { damage: 'card', key: cardKey, raw: '  [] ' },
];

type Operation = {
  operation: string;
  expected: 'route-edit-unavailable' | 'archive-unavailable';
  run: (current: BookEditor, route: LibraryRoute) => DecodeResult<unknown>;
};
const refused = 'route-edit-unavailable';
const tier = { name: '理想', conditions: [] };
const replacement = valueOf(createRouteBook(start.book.deck, { ...opening, id: 'other-opening' }, catalog));
const operations: Operation[] = [
  { operation: 'append', expected: refused, run: current => setCard(current, 1) },
  { operation: 'undo', expected: refused, run: current => undoBookAction(current) },
  { operation: 'landing', expected: refused, run: current => recordBookLanding(current) },
  { operation: 'correction', expected: refused, run: current => startActionEdit(current, 0, 'replace') },
  { operation: 'insertion', expected: refused, run: current => startActionEdit(current, 0, 'insertBefore') },
  { operation: 'window fork', expected: refused, run: current => startWindowForkDraft(current, point, []) },
  { operation: 'choice fork', expected: refused, run: current => startChoiceForkDraft(current, choice) },
  { operation: 'decision fork', expected: refused, run: current => startDecisionFork(current, 0) },
  { operation: 'trigger-order fork', expected: refused, run: current => forkTriggerOrder(current, 0, [1, 0]) },
  { operation: 'deletion preview', expected: refused, run: current => previewBookDeletion(current.book, child.ref.id) },
  { operation: 'deletion', expected: refused, run: current => deleteBookBranch(current.book, child.ref.id) },
  { operation: 'restore', expected: refused, run: current => restoreBookRevision(current.book, old) },
  { operation: 'revision list', expected: refused, run: current => listBookRevisions(current.book, old.id) },
  { operation: 'new revision', expected: refused, run: current => addBookRevision(current.book, old.id) },
  { operation: 'branch rename', expected: refused, run: current => renameBookBranch(current.book, old.id, '変更後') },
  { operation: 'stop', expected: refused,
    run: current => annotateBookBranch(current.book, child.ref.id, { kind: 'stop' }) },
  { operation: 'resume', expected: refused,
    run: current => annotateBookBranch(current.book, descendant.ref.id, { kind: 'resume' }) },
  { operation: 'breakdown', expected: refused,
    run: current => annotateBookBranch(current.book, old.id, { kind: 'breakdown', text: '除去' }) },
  { operation: 'mark', expected: refused,
    run: current => annotateBookBranch(current.book, grandchild.ref.id, { kind: 'mark', marked: true }) },
  { operation: 'save goals', expected: refused, run: current => saveRouteGoals(current.book, [tier]) },
  { operation: 'edit goals', expected: refused,
    run: current => editRouteGoals(current.book, { list: 'tiers', kind: 'add', index: 0, value: tier }) },
  { operation: 'route rename', expected: refused, run: (_, route) => renameLibraryRoute(route, '変更後') },
  { operation: 'opening replacement', expected: refused, run: (_, route) => replaceLibraryOpening(route, replacement) },
  { operation: 'getBookArchive', expected: 'archive-unavailable', run: current => getBookArchive(current.book) },
];

function reload(saved: LibraryRecords) {
  const exported = valueOf(exportLibrary(saved, { exportedAt: '2026-12-13T00:00:00Z', appVersion: 'test' }));
  return readLibrary(valueOf(parseLibraryExport(exported)).records);
}

const [intact] = reload(records).routes;
const control = valueOf(openSavedBranch(intact, old.id, getCard));

it.each(damageKinds.flatMap(kind => operations.map(operation => ({ ...kind, ...operation }))))(
  '$damage × $operation → $expected', ({ damage, key, raw, operation, expected, run }) => {
    const damaged = { ...records, [key]: raw };
    const library = reload(damaged);
    const [route] = library.routes;
    expect(library.problems.some(issue => issue.path.includes(key))).toBe(true);
    const current = valueOf(openSavedBranch(route, old.id, getCard));
    expect(current.session.state).toEqual(editor.session.state);
    const before = structuredClone(route);
    const diagnostic = { code: expected, reason: expect.stringMatching(/[ぁ-んァ-ン一-龯]/u) };
    const allowed = valueOf(run(control, intact));
    if (operation === 'route rename') expect(allowed).toMatchObject({ title: '変更後' });
    if (operation === 'opening replacement') {
      expect(allowed).toMatchObject({ book: { opening: replacement.opening } });
    }
    expect(library.problems.some(issue => issue.code === refused)).toBe(true);
    expect(run(current, route)).toMatchObject({ ok: false, diagnostic });
    expect(route).toEqual(before);
    expect(current.book).toEqual(before.book);
    const saved = valueOf(encodeLibrary(library));
    expect(saved).toEqual(damaged);
    const restored = reload(saved);
    expect(restored.problems).toEqual(library.problems);
    const again = valueOf(openSavedBranch(restored.routes[0], old.id, getCard));
    expect(again.session.state).toEqual(control.session.state);
    expect(again.session.actions).toEqual(control.session.actions);
    expect(valueOf(viewSavedRevision(restored.routes[0], old.id)).landing)
      .toEqual(control.session.nodes.at(-1)?.historical.landing);
    expect(again.book).toEqual(before.book);
    expect(run(again, restored.routes[0])).toMatchObject({ ok: false, diagnostic });
    if (operation === 'deletion') {
      expect(valueOf(previewBookDeletion(editor.book, child.ref.id)))
        .toEqual([child.ref.id, grandchild.ref.id, descendant.ref.id]);
      const untouched = valueOf(openSavedBranch(restored.routes[0], descendant.ref.id, getCard));
      expect(untouched.session.state).toEqual(descendant.session.state);
    }
    if (operation === 'getBookArchive') {
      if (damage === 'node historical') expect(again.book.nodes[responseNode]?.historical).toBeUndefined();
      if (damage === 'branch revision') expect(again.book.revisions[branchKey(grandchild.ref)]).toBeUndefined();
      const repaired = reload({ ...saved, [key]: records[key] });
      expect(repaired.problems).toEqual([]);
      const available = valueOf(openSavedBranch(repaired.routes[0], old.id, getCard));
      expect(valueOf(getBookArchive(available.book))).toEqual(valueOf(getBookArchive(editor.book)));
      expect(startActionEdit(available, 0, 'replace').ok).toBe(true);
    }
  });
