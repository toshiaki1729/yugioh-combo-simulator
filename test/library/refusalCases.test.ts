import { expect, it } from 'vitest';
import { branchKey } from '../../src/core';
import {
  encodeLibrary, openSavedBranch, readLibrary, recordKey, viewSavedRevision,
} from '../../src/library';
import {
  commitDecisionFork, deleteBookBranch, forkTriggerOrder, getBookArchive,
  getBookRevision, openBookBranch, previewBookDeletion,
  startActionEdit, startBookFork, startDecisionFork, undoBookAction, type BookEditor,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { runVidrium } from '../fixtures/trials/vidrium';
import { play } from '../moves/routeChoices';
import { scene } from '../moves/scene';
import { complete, fromSession, hand, manual, pay } from '../moves/selectionScene';
import { makeDrawHold } from './drawHold';
import { playBook } from '../moves/windowForkScene';
import { roundTrip } from './roundTrip';

const refused = { ok: false, diagnostic: { code: 'route-edit-unavailable' } };

function damageHistory(editor: BookEditor, action: number) {
  const { id, records } = roundTrip(editor.book, editor.session.catalog);
  const target = valueOf(getBookRevision(editor.book, editor.ref)).actions[action].at(-1)!;
  const key = recordKey('node', id, target);
  const node = JSON.parse(records[key]);
  node.value.historical = null;
  const damaged = { ...records, [key]: ' ' + JSON.stringify(node) };
  const loaded = readLibrary(damaged);
  const [route] = loaded.routes;
  expect(valueOf(viewSavedRevision(route, editor.ref)).actions[action].at(-1))
    .toMatchObject({ ok: false, diagnostic: { code: 'view-unavailable' } });
  return { damaged, loaded, route, target };
}

it('keeps a draw-correction-recheck hold when its history is lost and a payment correction is attempted', () => {
  const { held, book, session, later } = makeDrawHold();
  expect(held.repair?.firstActionIndex).toBe(3);
  expect(valueOf(getBookRevision(book, held.ref)).edit?.steps.at(-1)).toMatchObject({
    status: 'failed', diagnostic: { code: 'draw-correction-recheck' },
  });
  const { damaged, loaded, route } = damageHistory(held, 3);
  const opened = valueOf(openSavedBranch(route, held.ref.id, session.getCard));
  expect(startActionEdit(opened, 0, 'replace')).toMatchObject(refused);
  const saved = valueOf(encodeLibrary(loaded));
  expect(saved).toEqual(damaged);
  const again = valueOf(openSavedBranch(readLibrary(saved).routes[0], held.ref.id, session.getCard));
  for (const editor of [opened, again]) {
    expect(editor.repair?.firstActionIndex).toBe(3);
    expect(editor.session.state).toEqual(held.session.state);
    expect(editor.session.state.cards.find(card => card.instanceId === later)?.location).toEqual(hand);
  }
});

it('refuses subtree deletion and unrelated baseline undo with an unreadable grandchild', () => {
  const session = scene();
  const { catalog, getCard } = session;
  function fork(parent: BookEditor) {
    const child = valueOf(startBookFork(parent.book, parent.ref.id, {
      kind: 'window', nodeId: parent.session.nodes.at(-1)!.executable.id,
      windowId: parent.session.state.window!.id,
    }, catalog, getCard));
    return complete(child, manual(child.session, [pay]));
  }
  const prefix = complete(fromSession(session), manual(session, [pay]));
  const child = fork(prefix);
  const grandchild = fork(child);
  const descendant = fork(grandchild);
  expect(valueOf(previewBookDeletion(descendant.book, child.ref.id)))
    .toEqual([child.ref.id, grandchild.ref.id, descendant.ref.id]);
  const baseline = valueOf(openBookBranch(descendant.book, prefix.ref.id, catalog, getCard));
  const extended = complete(baseline, manual(baseline.session, [pay]));
  const undone = valueOf(undoBookAction(extended));
  expect(undone.session.state).toEqual(prefix.session.state);
  expect(undoBookAction(undone)).toMatchObject({ ok: false, diagnostic: { code: 'undo-shared-action' } });
  const { records, id } = roundTrip(extended.book, catalog);
  const key = recordKey('branch', id, branchKey(grandchild.ref));
  const damaged = { ...records, [key]: ' {' };
  const loaded = readLibrary(damaged);
  const [route] = loaded.routes;
  expect(previewBookDeletion(route.book, child.ref.id)).toMatchObject(refused);
  expect(deleteBookBranch(route.book, child.ref.id)).toMatchObject(refused);
  const saved = valueOf(encodeLibrary(loaded));
  expect(saved).toEqual(damaged);
  const [again] = readLibrary(saved).routes;
  for (const editor of [child, descendant]) {
    expect(valueOf(openSavedBranch(again, editor.ref.id, getCard)).session.state)
      .toEqual(editor.session.state);
  }
  const opened = valueOf(openSavedBranch(again, baseline.ref.id, getCard));
  expect(undoBookAction(opened)).toMatchObject(refused);
  expect(opened.session.state).toEqual(extended.session.state);
  expect(valueOf(encodeLibrary(readLibrary(saved)))).toEqual(damaged);
});

it('refuses the Vidrium trigger-order fork when the summon history is unreadable', () => {
  const { field, prefix } = runVidrium();
  const index = prefix.session.actions.length;
  const { damaged, loaded, route, target } = damageHistory(field, index);
  const opened = valueOf(openSavedBranch(route, field.ref.id, field.session.getCard));
  expect(opened.session.state).toEqual(field.session.state);
  expect(forkTriggerOrder(opened, index, [1, 0])).toMatchObject(refused);
  expect(opened.book.nodes[target]?.historical).toBeUndefined();
  expect(getBookArchive(opened.book)).toMatchObject({ ok: false, diagnostic: { code: 'archive-unavailable' } });
  expect(valueOf(encodeLibrary(loaded))).toEqual(damaged);
}, 15000);

it('refuses a shared summon correction without changing the decision branch name', () => {
  const start = fromSession(scene());
  const { opening, getCard } = start.session;
  const summoned = playBook(start, { kind: 'procedure', procedure: 'normal' },
    { source: opening.hand[0].card.instanceId, slot: 0 });
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const source = opening.hand[2].card.instanceId;
  const parent = playBook(summoned, set, { source, slot: 0 });
  const decision = valueOf(startDecisionFork(parent, 1));
  const child = valueOf(commitDecisionFork(decision, play(decision.session, set, { source, slot: 1 })));
  const original = valueOf(getBookRevision(child.book, child.ref));
  expect(original.derivedName).toBeTruthy();
  const { damaged, loaded, route } = damageHistory(child, 1);
  const opened = valueOf(openSavedBranch(route, parent.ref.id, getCard));
  expect(startActionEdit(opened, 0, 'replace')).toMatchObject(refused);
  const saved = valueOf(encodeLibrary(loaded));
  expect(saved).toEqual(damaged);
  const [again] = readLibrary(saved).routes;
  expect(valueOf(getBookRevision(again.book, child.ref)).derivedName).toBe(original.derivedName);
  expect(valueOf(viewSavedRevision(again, child.ref)).name).toBe(original.derivedName);
});
