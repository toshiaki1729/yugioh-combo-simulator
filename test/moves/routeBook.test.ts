import { expect, it } from 'vitest';
import { branchKey, matchesRecord, replayBranch } from '../../src/core';
import { addBookRevision, answerMoveDraft, BASELINE_BRANCH_ID, commitBareProcedure, commitBookAction,
  commitBookDraft, startMoveDraft,
  commitPlayerAction, createRouteBook, deleteBookBranch, getBookArchive, getBookRevision, openBookBranch,
  previewBookDeletion, recordBookLanding, recordLanding, rejudgeBookRevision, replayBookRevision,
  startBookFork, undoBookAction, viewBookRevision, type BookEditor, type RouteSession } from '../../src/moves';
import { valueOf, readSaved } from '../core/helpers/branchRoute';
import { scene, monster, spellTrap } from './scene';
import { inspectAction } from './chainScene';
import { select } from './draftScene';

const initial = scene();
const { deck, opening, catalog, getCard } = initial;
const empty = valueOf(createRouteBook(deck, opening, catalog));
const begin = () => valueOf(openBookBranch(empty, BASELINE_BRANCH_ID, catalog, getCard));
const summon = (session: RouteSession) => commitBareProcedure(session, { kind: 'normal',
  card: opening.hand[0].card.instanceId, materials: [], destination: monster(0) });
const set = (session: RouteSession) => commitBareProcedure(session, { kind: 'spellTrapSet',
  card: opening.hand[2].card.instanceId, destination: spellTrap(0) });

it('publishes only a completed move draft and reopens its exact records and action boundary', () => {
  const start = begin();
  const request = { kind: 'procedure', procedure: 'normal' } as const;
  const draft = startMoveDraft(request);
  expect(commitBookDraft(start, draft).kind).toBe('question');
  expect(commitBookDraft(start, answerMoveDraft(draft, select('missing'))).kind).toBe('refusal');
  const complete = inspectAction(start.session, request, q => select(q.candidates[0].id)).draft;
  const committed = commitBookDraft(start, complete);
  if (committed.kind !== 'complete') throw Error(committed.kind);
  expect(empty.nodes).toEqual({});
  const reopened = valueOf(openBookBranch(committed.editor.book, BASELINE_BRANCH_ID, catalog, getCard));
  expect(matchesRecord(reopened.session.nodes, valueOf(summon(initial)).nodes)).toBe(true);
  expect(reopened.session.actions).toEqual(committed.session.actions);
});

function forkAtTip(editor: BookEditor) {
  const { book, ref, session } = editor;
  return valueOf(startBookFork(book, ref.id, { kind: 'window', nodeId: session.nodes.at(-1)!.executable.id,
    windowId: session.state.window!.id }, catalog, getCard));
}

it.each(['parent', 'previousRevision', 'landing.baseline'])('C8 refuses deletion with a missing retained %s revision', field => {
  const baseline = valueOf(commitBookAction(begin(), summon));
  const child = forkAtTip(baseline);
  const sibling = forkAtTip(valueOf(openBookBranch(child.book, baseline.ref.id, catalog, getCard)));
  const landed = valueOf(recordBookLanding(sibling));
  const revision = valueOf(getBookRevision(landed.book, sibling.ref));
  const missing = { id: baseline.ref.id, revision: 'missing' };
  const damaged = { ...revision };
  if (field === 'parent') damaged.parent = missing;
  else if (field === 'previousRevision') damaged.branch = { ...revision.branch, previousRevision: 'missing' };
  else damaged.landing = { ...revision.landing!, baseline: { ...missing, tip: revision.branch.tip! } };
  const book = { ...landed.book, revisions: { ...landed.book.revisions, [branchKey(sibling.ref)]: damaged } };
  const before = JSON.stringify(book);
  expect(deleteBookBranch(book, child.ref.id)).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  expect(JSON.stringify(book)).toBe(before);
});

it('starts and undoes the slice-3 baseline, reserves consumed IDs and commits all or nothing', () => {
  expect(createRouteBook({ ...deck, revision: 'missing' }, opening, catalog)).toMatchObject({ ok: false });
  const start = begin();
  expect(valueOf(getBookRevision(empty, start.ref))).toMatchObject({ branch: { tip: null }, actions: [], parent: null });
  expect(valueOf(viewBookRevision(empty, start.ref)).actions).toEqual([]);
  expect(valueOf(rejudgeBookRevision(empty, start.ref, catalog)).changed).toEqual([]);
  expect(undoBookAction(start)).toMatchObject({ ok: false, diagnostic: { code: 'empty-route' } });
  const committed = valueOf(commitBookAction(start, summon));
  const landed = valueOf(recordBookLanding(committed));
  const legacy = valueOf(recordLanding(valueOf(summon(initial))));
  expect(matchesRecord(landed.session.nodes, legacy.nodes)).toBe(true);
  const saved = JSON.stringify(landed.book);
  expect(commitBookAction(landed, session => commitBareProcedure(session, { kind: 'normal', materials: [],
    destination: monster(1), card: opening.hand[1].card.instanceId }))).toMatchObject({
    ok: false, diagnostic: { code: 'normal-summon-exhausted' } });
  expect(JSON.stringify(landed.book)).toBe(saved);
  const undone = valueOf(undoBookAction(landed));
  expect(valueOf(getBookRevision(undone.book, undone.ref)).branch.tip).toBeNull();
  expect(undone.session.state).toEqual(start.session.state);
  expect(undone.book.nodes).toEqual({});
  const again = valueOf(commitBookAction(undone, summon));
  expect(again.session.nodes[0].executable.id).not.toBe(committed.session.nodes[0].executable.id);
  expect(again.book.saveRevision).not.toBe(again.ref.revision);
  const samples = Array.from({ length: 101 }, () => {
    const start = performance.now();
    valueOf(commitBookAction(committed, set));
    return performance.now() - start;
  });
  console.info('Book action: Set with automatic pass, median ms (101 runs):', samples.sort((a,b) => a-b)[50].toFixed(3));
});

it('blocks undo at the fork and at shared nodes, and restores the board before a grouped action', () => {
  const baseline = valueOf(commitBookAction(begin(), summon));
  const child = forkAtTip(baseline);
  const parent = valueOf(openBookBranch(child.book, baseline.ref.id, catalog, getCard));
  expect(undoBookAction(parent)).toMatchObject({ ok: false, diagnostic: { code: 'undo-shared-action' } });
  expect(undoBookAction(child)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  const extended = valueOf(commitBookAction(child, set));
  const reopened = valueOf(openBookBranch(extended.book, child.ref.id, catalog, getCard));
  expect(reopened.session.actions.map(row => row.nodeIds.length)).toEqual([1, 2]);
  const undone = valueOf(undoBookAction(reopened));
  const read = readSaved(valueOf(getBookArchive(undone.book)));
  expect(undone.session.state).toEqual(valueOf(replayBranch(read, child.ref, catalog)).state);
  expect(undone.session.state).toEqual(child.session.state);
  expect(valueOf(getBookRevision(undone.book, parent.ref))).toEqual(valueOf(getBookRevision(parent.book, parent.ref)));
});

it('protects an interior shared node and keeps a retained revision after the current baseline becomes empty', () => {
  const first = valueOf(commitBookAction(begin(), summon));
  const full = valueOf(recordBookLanding(valueOf(commitBookAction(first, set))));
  const child = forkAtTip(full);
  const revised = valueOf(addBookRevision(child.book, first.ref.id));
  const current = valueOf(getBookRevision(revised, first.ref.id));
  const earlier = valueOf(getBookRevision(first.book, first.ref));
  const { landing, ...withoutLanding } = current;
  const shorter = { ...revised, revisions: { ...revised.revisions,
    [branchKey(current.branch)]: { ...withoutLanding, actions: earlier.actions,
      branch: { ...current.branch, tip: earlier.branch.tip } } } };
  const opened = valueOf(openBookBranch(shorter, first.ref.id, catalog, getCard));
  expect(undoBookAction(opened)).toMatchObject({ ok: false, diagnostic: { code: 'undo-shared-action' } });
  const deleted = valueOf(deleteBookBranch(shorter, child.ref.id));
  const undone = valueOf(undoBookAction(valueOf(openBookBranch(deleted, first.ref.id, catalog, getCard))));
  expect(valueOf(getBookRevision(undone.book, undone.ref)).branch.tip).toBeNull();
  expect(valueOf(viewBookRevision(undone.book, full.ref)).landing).toEqual(full.session.nodes.at(-1)!.historical.landing);
  expect(valueOf(replayBookRevision(undone.book, full.ref, catalog, getCard)).state).toEqual(full.session.state);
  expect(valueOf(rejudgeBookRevision(undone.book, full.ref, catalog)).blockedAt).toBeUndefined();
});

it.each(['baseline', 'fork'])('preserves a retained child without a landing after undo on its %s parent', kind => {
  const baseline = valueOf(commitBookAction(begin(), summon));
  const parent = kind === 'baseline' ? baseline : valueOf(commitBookAction(forkAtTip(baseline), set));
  const child = valueOf(commitBookAction(forkAtTip(parent), session => commitBareProcedure(session, {
    kind: 'spellTrapSet', card: opening.hand[3].card.instanceId, destination: spellTrap(1),
  })));
  const history = valueOf(viewBookRevision(child.book, child.ref));
  expect(history.landing).toBeUndefined();
  const revised = valueOf(addBookRevision(child.book, child.ref.id));
  const deleted = valueOf(deleteBookBranch(revised, child.ref.id));
  const undone = valueOf(undoBookAction(valueOf(openBookBranch(deleted, parent.ref.id, catalog, getCard))));
  const book = undone.book;
  expect(valueOf(viewBookRevision(book, child.ref))).toEqual(history);
  expect(valueOf(replayBookRevision(book, child.ref, catalog, getCard)).state).toEqual(child.session.state);
  expect(valueOf(rejudgeBookRevision(book, child.ref, catalog)).blockedAt).toBeUndefined();
  expect(valueOf(getBookRevision(book, parent.ref))).toStrictEqual(valueOf(getBookRevision(parent.book, parent.ref)));
  expect(valueOf(getBookRevision(book, undone.ref)).branch.previousRevision).toBe(parent.ref.revision);
  if (kind === 'baseline') expect(valueOf(getBookRevision(book, undone.ref)).branch.tip).toBeNull();
  const archive = valueOf(getBookArchive(book));
  expect(archive.index.branches).toContainEqual(child.ref);
  expect(valueOf(replayBranch(readSaved(archive), child.ref, catalog)).state).toEqual(child.session.state);
});

it.each(['direct', 'ancestor', 'missing ancestor'])('checks %s evidence only on the branch that cites it', damage => {
  const parent = valueOf(commitBookAction(begin(), summon));
  const child = valueOf(commitBookAction(forkAtTip(parent), set));
  const book = structuredClone(child.book);
  const tip = child.session.nodes.at(-1)!.executable.id;
  book.nodes[tip].historical.judgment.evidenceIds = ['claim'];
  const sources = [['claim', 'intermediate'], ['intermediate', 'original'], ['original', '']].map(([id, base]) => ({
    id, kind: 'application' as const, context: deck.context, url: 'urn:test:' + id,
    isUnconfirmed: true, sourceRevision: '1', premises: [], derivedFrom: base ? [base] : [],
  }));
  const damaged = damage === 'direct' ? sources[0] : sources[2];
  if (damage === 'missing ancestor') damaged.derivedFrom = ['missing'];
  else Object.assign(damaged, { url: null });
  const damagedBook = { ...book, evidence: [...book.evidence, ...sources] };
  const saved = JSON.stringify(damagedBook);
  const childResult = recordBookLanding(valueOf(openBookBranch(damagedBook, child.ref.id, catalog, getCard)));
  expect(childResult).toMatchObject({ ok: false, diagnostic: {
    code: damage === 'missing ancestor' ? 'missing-entry' : 'invalid-string',
    path: ['evidence', damagedBook.evidence.indexOf(damaged), ...(damage === 'missing ancestor' ? ['derivedFrom', 0] : ['url'])],
  } });
  expect(JSON.stringify(damagedBook)).toBe(saved);
  const landed = valueOf(recordBookLanding(valueOf(openBookBranch(damagedBook, parent.ref.id, catalog, getCard))));
  expect(valueOf(viewBookRevision(landed.book, landed.ref)).landing).toBeDefined();
});

it('retains the choice origin, annotations and old revision after deleting a subtree', () => {
  function choose(optionKey: string) {
    return (session: RouteSession) => commitPlayerAction(session, [({ nextId }) => ({
      lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
      clauses: [{ clauseKey: 'select', phase: 'procedure', status: 'applied', operations: [],
        choices: [{ kind: 'option', choiceKey: 'which', optionKey }] }], summary: optionKey, checked: optionKey,
    })]);
  }
  const parent = valueOf(commitBookAction(begin(), choose('first')));
  const origin = parent.session.nodes[0].executable.id;
  const choice = valueOf(startBookFork(parent.book, parent.ref.id, { kind: 'choice', nodeId: origin,
    clauseKey: 'select', choiceKey: 'which', replace: choose('second') }, catalog, getCard));
  const alternative = choice.session.nodes[0].executable;
  expect(alternative.choiceOrigin).toMatchObject({ nodeId: origin, choiceKey: 'which' });
  expect(undoBookAction(valueOf(openBookBranch(choice.book, parent.ref.id, catalog, getCard))))
    .toMatchObject({ ok: false, diagnostic: { code: 'undo-shared-action' } });
  expect(undoBookAction(choice)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  const landed = valueOf(recordBookLanding(choice));
  const previous = valueOf(getBookRevision(landed.book, choice.ref));
  const notes = { interruptionDetails: ['one\ntwo'], stopReason: 'stop', unresolved: ['missing'] };
  const goals = { head: 'g2', history: [{ revision: 'g1' }, { revision: 'g2' }] };
  const annotated = { ...landed.book, goals, revisions: { ...landed.book.revisions, [branchKey(choice.ref)]: {
    ...previous, branch: { ...previous.branch, notes, criticalWindows: [choice.session.state.window!.id] },
    landing: { ...previous.landing!, ...notes, criticalWindows: [choice.session.state.window!.id] },
  } } };
  const historical = valueOf(viewBookRevision(annotated, choice.ref));
  const revised = valueOf(addBookRevision(annotated, choice.ref.id));
  const head = valueOf(openBookBranch(revised, choice.ref.id, catalog, getCard));
  expect(valueOf(getBookRevision(revised, head.ref)).branch.previousRevision).toBe(choice.ref.revision);
  const continued = valueOf(commitBookAction(head, set));
  expect(valueOf(getBookRevision(continued.book, continued.ref)).branch.notes)
    .toEqual({ interruptionDetails: [], unresolved: ['missing'] });
  const nested = forkAtTip(continued);
  expect(valueOf(previewBookDeletion(nested.book, head.ref.id))).toEqual([head.ref.id, nested.ref.id]);
  expect(deleteBookBranch(nested.book, BASELINE_BRANCH_ID)).toMatchObject({ ok: false, diagnostic: { code: 'delete-baseline' } });
  const removed = valueOf(deleteBookBranch(nested.book, head.ref.id));
  expect(removed.goals).toEqual(goals);
  expect(Object.keys(removed.heads)).toEqual([BASELINE_BRANCH_ID]);
  expect(openBookBranch(removed, choice.ref.id, catalog, getCard).ok).toBe(false);
  expect(valueOf(viewBookRevision(removed, choice.ref))).toEqual(historical);
  expect(removed.nodes[alternative.id]).toBeDefined();
  expect(removed.nodes[origin]).toBeDefined();
  expect(valueOf(replayBookRevision(removed, choice.ref, catalog, getCard)).state).toEqual(choice.session.state);
  expect(valueOf(getBookRevision(removed, head.ref))).toEqual(valueOf(getBookRevision(revised, head.ref)));
  expect(getBookRevision(removed, continued.ref).ok).toBe(false);
  const newChild = forkAtTip(valueOf(openBookBranch(removed, BASELINE_BRANCH_ID, catalog, getCard)));
  expect(BigInt(newChild.book.counter)).toBeGreaterThan(BigInt(nested.book.counter));
  expect(newChild.ref.id).not.toEqual(nested.ref.id);
});
