import { expect, it, vi } from 'vitest';
import { branchKey, readArchive, type BranchId } from '../../src/core';
import {
  BASELINE_BRANCH_ID, commitBookAction, commitBookDraft, compareBookBranch, createRouteBook, deleteBookBranch, getBookArchive,
  getBookRevision, listBookResponsePoints, listBookRevisions, openBookBranch, prepareActionEdit,
  publishActionEdit, recordBookLanding, rejudgeBookRevision, replayBookRevision, restoreBookRevision,
  startActionEdit, startBookFork, undoBookAction, viewBookRevision, type BookEditor, type RouteBook,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from './scene';
import { play } from './routeChoices';
import { playBook } from './windowForkScene';
import { inspectAction } from './chainScene';
import { select } from './draftScene';

const { deck, opening, catalog, getCard } = scene();
const [monster,, spell, trap] = opening.hand.map(row => row.card.instanceId);
const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
const open = (book: RouteBook, id: BranchId = BASELINE_BRANCH_ID) =>
  valueOf(openBookBranch(book, id, catalog, getCard));
const history = (editor: BookEditor) => valueOf(viewBookRevision(editor.book, editor.ref));
const read = (editor: BookEditor) => valueOf(getBookRevision(editor.book, editor.ref));
function fork(editor: BookEditor) {
  const { state, nodes } = editor.session;
  return valueOf(startBookFork(editor.book, editor.ref.id, { kind: 'window',
    nodeId: nodes.at(-1)!.executable.id, windowId: state.window!.id }, catalog, getCard));
}
function replaceSet(editor: BookEditor, index: number, card: typeof spell, slot: number) {
  const edit = valueOf(startActionEdit(editor, index, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, set, { source: card, slot })));
  return open(valueOf(publishActionEdit(editor.book, preview)), editor.ref.id);
}
function makeBlocked() {
  const baseline = valueOf(recordBookLanding(playBook(open(valueOf(createRouteBook(deck, opening, catalog))),
    { kind: 'procedure', procedure: 'normal' }, { source: monster, slot: 0 })));
  const sibling = playBook(fork(baseline), set, { source: spell, slot: 0 });
  const child = fork(open(sibling.book));
  const first = playBook(child, set, { source: spell, slot: 0 });
  const last = playBook(first, set, { source: trap, slot: 1 });
  const landed = valueOf(recordBookLanding(last));
  const revision = read(landed);
  const window = last.session.state.window!.id;
  const notes = { interruptionDetails: ['行 1\n行 2'], unresolved: [] };
  const annotated = { ...revision, branch: { ...revision.branch, notes, criticalWindows: [window] },
    landing: { ...revision.landing!, ...notes, criticalWindows: [window] } };
  const old = open({ ...landed.book, revisions: { ...landed.book.revisions,
    [branchKey(landed.ref)]: annotated } }, child.ref.id);
  return { old, sibling, child, baseline, blocked: replaceSet(old, 1, trap, 0) };
}

it('opens the repair editor when a valid prefix action has an unreadable historical summary', () => {
  const { blocked } = makeBlocked();
  const book = structuredClone(blocked.book);
  const id = read(blocked).actions[0][0];
  Object.assign(book.nodes[id].historical, { summary: null });
  expect(viewBookRevision(book, blocked.ref)).toMatchObject({ ok: false, diagnostic: { code: 'invalid-string' } });
  const opened = open(book, blocked.ref.id);
  expect(opened.session.state).toEqual(blocked.session.state);
  expect(opened.repair).toEqual(blocked.repair);
});

it.each(['summary', 'record', 'restored record'])('keeps a damaged suffix %s local to its node during repair', damage => {
  const { old, blocked } = makeBlocked();
  let book = structuredClone(blocked.book);
  if (damage === 'restored record') {
    book = valueOf(restoreBookRevision(valueOf(restoreBookRevision(book, old.ref)), blocked.ref));
  }
  const group = read(blocked).actions[2];
  const nodeIndex = damage === 'summary' ? 0 : 1;
  const nodeId = group[nodeIndex];
  if (damage === 'summary') Object.assign(book.nodes[nodeId].historical, { summary: null });
  else Object.assign(book.nodes[nodeId], { historical: null });
  const opened = open(book, blocked.ref.id);
  expect(opened.session.state).toEqual(blocked.session.state);
  expect(opened.repair?.firstActionIndex).toBe(2);
  expect(opened.repair?.suffix).toEqual([blocked.repair!.suffix[0].filter(row => row.nodeId !== nodeId)]);
  expect(opened.repair?.suffixProblems).toMatchObject([{ actionIndex: 2, nodeIndex, nodeId,
    diagnostic: { code: damage === 'summary' ? 'invalid-string' : 'invalid-object' } }]);
  const continued = playBook(opened, set, { source: spell, slot: 2 });
  expect(read(continued).branch.previousRevision).toBe(opened.ref.revision);
  expect(valueOf(recordBookLanding(continued)).session.state).toEqual(continued.session.state);
});

it('lists creation times and T51 steps and restores archived annotations after a later sibling correction', () => {
  using clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const { old, sibling, blocked } = makeBlocked();
  clock.mockReturnValue(2000);
  const later = replaceSet(open(blocked.book, sibling.ref.id), 1, trap, 1);
  const previousBook = JSON.stringify(later.book);
  const siblingView = history(later);
  clock.mockReturnValue(3000);
  const restored = valueOf(restoreBookRevision(later.book, old.ref));
  const reopened = open(restored, old.ref.id);
  expect(JSON.stringify(later.book)).toBe(previousBook);
  expect(restored.nodes).toBe(later.book.nodes);
  expect(BigInt(restored.counter)).toBe(BigInt(later.book.counter) + 1n);
  expect(BigInt(restored.saveRevision)).toBe(BigInt(later.book.saveRevision) + 1n);
  expect(restored.heads[later.ref.id]).toBe(later.ref.revision);
  expect(restored.revisions[branchKey(later.ref)]).toBe(read(later));
  expect(history(open(restored, later.ref.id))).toEqual(siblingView);
  expect(read(reopened)).toMatchObject({ actions: read(old).actions, parent: read(old).parent,
    branch: { ...read(old).branch, revision: reopened.ref.revision, previousRevision: blocked.ref.revision } });
  expect(history(reopened).actions).toEqual(history(old).actions);
  expect(history(reopened).landing).toEqual(history(old).landing);
  expect(reopened.session.state).toEqual(old.session.state);
  expect(valueOf(listBookRevisions(restored, old.ref.id))).toMatchObject([
    { ...reopened.ref, createdAt: 3000, isCurrent: true, change: { kind: 'restore', source: old.ref } },
    { ...blocked.ref, createdAt: 1000, isCurrent: false, description: '2 番目の操作を訂正',
      edit: read(blocked).edit, change: { kind: 'replace', actionIndex: 1 } },
    { ...old.ref, createdAt: 1000, isCurrent: false, change: { kind: 'fork' } },
  ]);
  expect(restoreBookRevision(restored, reopened.ref)).toMatchObject({ ok: false, diagnostic: { code: 'revision-already-current' } });
  const damaged = structuredClone(restored);
  Object.assign(damaged.nodes[read(old).branch.tip!].executable, { lifecycle: null });
  expect(valueOf(viewBookRevision(damaged, old.ref))).toEqual(history(old));
  expect(replayBookRevision(damaged, old.ref, catalog, getCard).ok).toBe(false);
  const restoredBlocked = open(valueOf(restoreBookRevision(restored, blocked.ref)), blocked.ref.id);
  expect(restoredBlocked.repair).toEqual(blocked.repair);
});

it('repairs a whole blocked action, lands, and round-trips all revisions through deletion', () => {
  const { old, blocked, sibling } = makeBlocked();
  const compared = valueOf(compareBookBranch(blocked.book, blocked.ref));
  expect(compared.after.status).toBe('blocked');
  expect(compared.after.previousLanding).toMatchObject({ kind: 'previous-landing', ref: old.ref, landing: read(old).landing });
  for (const unavailable of [compared.after.landing, compared.after.evaluation, compared.interruptions.after,
    compared.opponentDrawCount.after, compared.followUps.after, compared.hand, compared.differences]) expect(unavailable).toBeUndefined();
  const saved = history(blocked);
  expect(blocked.repair).toMatchObject({ firstActionIndex: 2, label: '確かめ直しが必要',
    suffix: saved.actions.slice(2) });
  expect(blocked.repair!.suffix[0].map(row => row.operationsApplied)).toEqual([true, false]);
  expect(blocked.session.actions.map(action => action.nodeIds)).toEqual(read(blocked).actions.slice(0, 2));
  const tip = blocked.session.nodes.at(-1)!.executable.id;
  expect(valueOf(listBookResponsePoints(blocked)).at(-1)?.nodeId).toBe(tip);
  expect(replayBookRevision(blocked.book, blocked.ref, catalog, getCard).ok).toBe(false);
  expect(rejudgeBookRevision(blocked.book, blocked.ref, catalog).ok).toBe(true);
  const draft = inspectAction(blocked.session, set, question => {
    if (question.kind === 'source') return select(spell);
    if (question.kind === 'slot') return select(question.candidates.find(c =>
      c.slot && 'slot' in c.slot && c.slot.slot === 2)!.id);
  });
  const result = commitBookDraft(blocked, draft.draft);
  if (result.kind !== 'complete') throw Error(result.kind);
  const continued = result.editor;
  expect(continued.repair).toBeUndefined();
  expect(valueOf(getBookRevision(continued.book, blocked.ref))).toBe(read(blocked));
  expect(continued.book.saveRevision).toBe(String(BigInt(blocked.book.saveRevision) + 1n));
  expect(continued.session.actions.at(-1)!.nodeIds.every(id => !blocked.book.nodes[id])).toBe(true);
  expect(read(continued).branch).toMatchObject({ previousRevision: blocked.ref.revision, criticalWindows: [] });
  expect(read(continued).change.kind).toBe('repair');
  const landed = valueOf(recordBookLanding(continued));
  const book: RouteBook = JSON.parse(JSON.stringify(landed.book));
  expect(book).toStrictEqual(landed.book);
  expect(valueOf(readArchive(valueOf(getBookArchive(book)))).diagnostics).toEqual([]);
  expect(open(book, landed.ref.id).session.state).toEqual(landed.session.state);
  expect(valueOf(viewBookRevision(book, landed.ref)).landing).toBeDefined();
  expect(valueOf(viewBookRevision(book, blocked.ref))).toEqual(saved);
  expect(valueOf(viewBookRevision(book, old.ref))).toEqual(history(old));
  const deleted = valueOf(deleteBookBranch(book, landed.ref.id));
  expect(deleted.heads[landed.ref.id]).toBeUndefined();
  expect(valueOf(viewBookRevision(deleted, blocked.ref))).toEqual(saved);
  expect(valueOf(viewBookRevision(deleted, old.ref))).toEqual(history(old));
  expect(open(deleted, sibling.ref.id).session.state).toEqual(sibling.session.state);
});

it('preserves the fork when a shared action fails before it, and reopens it after correcting the source', () => {
  const { old } = makeBlocked();
  const nested = fork(old);
  const changed = replaceSet(open(nested.book, old.ref.id), 1, trap, 0);
  const child = open(changed.book, nested.ref.id);
  expect(child.repair?.forkProblem?.code).toBe('repair-before-fork');
  expect(recordBookLanding(child)).toMatchObject({ ok: false, diagnostic: { code: 'repair-before-fork' } });
  expect(undoBookAction(child)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  expect(commitBookAction(child, session => ({ ok: true, value: session }))).toMatchObject({
    ok: false, diagnostic: { code: 'repair-before-fork' } });
  const fixed = replaceSet(changed, 1, spell, 0);
  const reopened = open(fixed.book, child.ref.id);
  expect(reopened.repair).toBeUndefined();
  expect(reopened.session.state.cards).toEqual(expect.arrayContaining(nested.session.state.cards
    .filter(row => row.location.zone === 'hand')));
  expect(valueOf(viewBookRevision(fixed.book, child.ref)).actions).toEqual(history(child).actions);
});

it('can land directly on the valid prefix or undo to the fork while retaining the failed revision', () => {
  const { blocked, child } = makeBlocked();
  const direct = valueOf(recordBookLanding(blocked));
  expect(read(direct).actions).toEqual(read(blocked).actions.slice(0, 2));
  expect(read(direct).landing?.cards).toEqual(valueOf(recordBookLanding(open(direct.book, direct.ref.id)))
    .session.nodes.at(-1)!.historical.landing?.cards);
  const undone = valueOf(undoBookAction(blocked));
  expect(undone.session.state).toEqual(child.session.state);
  expect(undoBookAction(undone)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  expect(history(open(undone.book, undone.ref.id)).actions).toHaveLength(1);
  expect(valueOf(viewBookRevision(undone.book, blocked.ref))).toEqual(history(blocked));
  const continued = valueOf(commitBookAction(blocked, session => ({ ok: true,
    value: play(session, set, { source: spell, slot: 2 }) })));
  expect(read(continued).branch.previousRevision).toBe(blocked.ref.revision);
});
