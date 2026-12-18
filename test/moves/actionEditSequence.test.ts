import { expect, it } from 'vitest';
import { branchKey, CURRENT_EVALUATOR_VERSION, type HistoryNode, type NodeId } from '../../src/core';
import { BASELINE_BRANCH_ID, addBookRevision, answerMoveDraft, commitBookAction, commitMoveDraft, commitPlayerAction, createRouteBook,
  getBookForkReview, getBookRevision, openBookBranch, prepareActionEdit, previewActionEdit, publishActionEdit,
  rejudgeBookRevision, startActionEdit, startBookFork, startChoiceForkDraft, startMoveDraft,
  listBookChoices, listBookRevisions, replayBookRevision, undoBookAction, viewBookRevision, type ActionStep, type BookEditor,
  type DraftAnswer, type DraftQuestion, type DraftRequest, type RouteBook } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from './scene';
import { clause, definition, select, withEffects } from './draftScene';
import { activateResponse, commitDraft, playBook } from './windowForkScene';
import { play } from './routeChoices';
import { inspectAction } from './chainScene';

function begin(session = scene()) {
  const { deck, opening, catalog, getCard } = session;
  return valueOf(openBookBranch(valueOf(createRouteBook(deck, opening, catalog)), BASELINE_BRANCH_ID, catalog, getCard));
}
function open(book: RouteBook, editor: BookEditor) {
  return valueOf(openBookBranch(book, editor.ref.id, editor.session.catalog, editor.session.getCard));
}
const procedure: ActionStep = ({ nextId }) => ({ lifecycle: { kind: 'procedure', opens: {
  kind: 'afterProcedure', id: nextId('window') } }, summary: '手順', checked: '確認しました。' });
const pass: ActionStep = ({ state }) => ({ actor: 'opponent', lifecycle: { kind: 'pass', window: state.window! },
  summary: 'パス', checked: '確認しました。' });
const one: [ActionStep] = [procedure], three: [ActionStep, ActionStep, ActionStep] = [procedure, pass, procedure];

function manualResponse(q: DraftQuestion): DraftAnswer | undefined {
  if (q.kind === 'effect') return select('manual');
  if (q.kind === 'manualClause') return select('finish');
  if (q.kind === 'manualNotes') return { kind: 'notes', notes: {
    playerChoice: '手札から発動しました。', evidenceNote: '処理を確認しました。' } };
}

it('opens all eleven slice-3 requests on the replayed prefix with the ordinary candidates and refusals', () => {
  const start = begin();
  const first = valueOf(commitBookAction(start, s => commitPlayerAction(s, one)));
  const current = valueOf(commitBookAction(first, s => commitPlayerAction(s, [pass, procedure])));
  const edit = valueOf(startActionEdit(current, 1, 'replace'));
  const forms: DraftRequest[] = [ ...(['normal', 'monsterSet', 'spellTrapSet', 'synchro', 'xyz', 'link'] as const)
    .map(procedure => ({ kind: 'procedure' as const, procedure })), { kind: 'activation' },
    { kind: 'manualActivation', description: { domain: 'monster' } }, { kind: 'manualProcedure' },
    { kind: 'specialProcedure' }, { kind: 'resolution' } ];
  for (const form of forms) {
    const draft = startMoveDraft(form);
    const ordinary = commitMoveDraft(first.session, draft);
    const correction = previewActionEdit(edit, draft);
    if (ordinary.kind === 'question' && correction.kind === 'question') {
      expect(correction.question.kind).toBe(ordinary.question.kind);
      expect(correction.question.candidates).toEqual(ordinary.question.candidates);
    } else if (ordinary.kind === 'refusal' && correction.kind === 'refusal') {
      expect(correction.diagnostic.code).toBe(ordinary.diagnostic.code);
    } else throw Error(`Unexpected form state: ${form.kind}, ${ordinary.kind}, ${correction.kind}`);
  }
});

it('publishes 1→3 and 3→1 as single actions, rechecks the group, and refuses an invalid last node atomically', () => {
  const original = valueOf(commitBookAction(begin(), s => commitPlayerAction(s, one)));
  const edit = valueOf(startActionEdit(original, 0, 'replace'));
  const finished = valueOf(commitPlayerAction(edit.session, three));
  const preview = valueOf(prepareActionEdit(edit, finished));
  expect(original.session.actions[0].nodeIds).toHaveLength(1);
  const expanded = open(valueOf(publishActionEdit(original.book, preview)), original);
  expect(expanded.session.actions.map(row => row.nodeIds.length)).toEqual([3]);
  const saved = JSON.stringify(original.book);
  const nodes = finished.nodes.map((row, index) => index !== 2 ? row : { ...row,
    executable: { ...row.executable, lifecycle: finished.nodes[1].executable.lifecycle } });
  expect(prepareActionEdit(edit, { ...finished, nodes })).toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
  expect(JSON.stringify(original.book)).toBe(saved);
  expect(publishActionEdit(expanded.book, preview)).toMatchObject({ ok: false, diagnostic: { code: 'edit-preview-stale' } });
  expect(startActionEdit(original, 2, 'replace')).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  const shrink = valueOf(startActionEdit(expanded, 0, 'replace'));
  expect(prepareActionEdit(shrink, shrink.session)).toMatchObject({ ok: false, diagnostic: { code: 'node-id-mismatch' } });
  const shorter = valueOf(prepareActionEdit(shrink, valueOf(commitPlayerAction(shrink.session, one))));
  const current = open(valueOf(publishActionEdit(expanded.book, shorter)), expanded);
  expect(current.session.actions.map(row => row.nodeIds.length)).toEqual([1]);
  expect(valueOf(viewBookRevision(current.book, expanded.ref)).actions[0]).toHaveLength(3);
  const undone = valueOf(undoBookAction(current));
  expect(undone.session.actions).toHaveLength(0);
  const event = valueOf(getBookRevision(undone.book, undone.ref)).edit!;
  expect(event.submitted.every(id => undone.book.nodes[id])).toBe(true);
  const next = valueOf(addBookRevision(undone.book, undone.ref.id));
  expect(valueOf(getBookRevision(next, undone.ref.id)).edit).toBeUndefined();
});

it('keeps an answer at a disappearing interior window and its descendants, with review surviving undo and two corrections', () => {
  const original = valueOf(commitBookAction(begin(), s => commitPlayerAction(s, three)));
  const fork = (editor: BookEditor, id: NodeId) => {
    const point = editor.book.nodes[id].executable.lifecycle;
    if (!('opens' in point)) throw Error('Expected window');
    return valueOf(startBookFork(editor.book, editor.ref.id, { kind: 'window', nodeId: id,
      windowId: point.opens.id }, editor.session.catalog, editor.session.getCard));
  };
  const child = activateResponse(original, original.session.actions[0].nodeIds[0], 90001, manualResponse);
  const grandchild = fork(child, child.session.nodes.at(-1)!.executable.id);
  const editor = open(grandchild.book, original);
  const edit = valueOf(startActionEdit(editor, 0, 'replace'));
  const set = play(edit.session, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: edit.session.opening.hand[2].card.instanceId, slot: 0 });
  const result = valueOf(prepareActionEdit(edit, set));
  expect(result.retained.map(row => row.id)).toEqual([child.ref.id, grandchild.ref.id]);
  const next = valueOf(publishActionEdit(editor.book, result));
  for (const old of [child, grandchild]) {
    expect(next.heads[old.ref.id]).toBe(old.ref.revision);
    expect(next.forkReviews?.[branchKey(old.ref)]).toEqual(original.ref);
    expect(next.revisions[branchKey(old.ref)]).toBe(editor.book.revisions[branchKey(old.ref)]);
    expect(open(next, old).session.state).toEqual(old.session.state);
  }
  const replyEdit = valueOf(startActionEdit(open(next, child), 1, 'replace'));
  const replyDraft = inspectAction(replyEdit.session, { kind: 'windowResponse', branch: replyEdit.ref,
    windowId: replyEdit.session.state.window!.id, warned: [] }, question =>
    question.kind === 'declareName' ? { kind: 'name', konamiId: 90001 } : manualResponse(question));
  const reviewed = previewActionEdit(replyEdit, replyDraft.draft);
  if (reviewed.kind !== 'preview') throw Error(JSON.stringify(reviewed));
  const republished = valueOf(publishActionEdit(next, reviewed.preview));
  const descendant = open(republished, grandchild);
  expect(descendant.ref.revision).not.toBe(grandchild.ref.revision);
  expect(republished.forkReviews?.[branchKey(descendant.ref)]).toBeUndefined();
  expect(descendant.forkReview).toEqual(original.ref);
  expect(valueOf(getBookRevision(republished, descendant.ref)).parent?.revision).not.toBe(child.ref.revision);
  expect(valueOf(listBookRevisions(republished, descendant.ref.id))[0].forkReview).toEqual(original.ref);
  const lost = valueOf(startActionEdit(open(next, child), 0, 'replace'));
  const replacement = play(lost.session, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: lost.session.opening.hand[2].card.instanceId, slot: 0 });
  expect(prepareActionEdit(lost, replacement)).toMatchObject({ ok: false, diagnostic: { code: 'edit-fork-lost' } });
  // 孫の旧版がこの親を参照していると、通常の取り消しでも親に新しい版ができる。
  const advanced = valueOf(addBookRevision(next, grandchild.ref.id));
  const moved = playBook(open(advanced, child), { kind: 'resolution' });
  let retained = valueOf(undoBookAction(moved));
  expect(retained.ref.revision).not.toBe(child.ref.revision);
  expect(getBookForkReview(retained.book, retained.ref.id)).toEqual(original.ref);
  retained = playBook(retained, { kind: 'resolution' });
  for (let i = 0; i < 2; i++) {
    const correction = valueOf(startActionEdit(retained, retained.session.actions.length - 1, 'replace'));
    const review = valueOf(prepareActionEdit(correction, play(correction.session, { kind: 'resolution' })));
    retained = open(valueOf(publishActionEdit(retained.book, review)), retained);
    expect(getBookForkReview(retained.book, retained.ref)).toEqual(original.ref);
    expect(valueOf(getBookRevision(retained.book, retained.ref)).parent).toEqual(original.ref);
  }
});

it.each(['effect', 'stayOnField'] as const)('retains a child when a manual Spell Card activation changes to %s', activation => {
  const start = begin();
  const source = start.session.opening.hand[2].card.instanceId;
  const request = { kind: 'manualActivation', source,
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } } as const;
  const original = playBook(start, request, { slot: 0 });
  const node = original.session.nodes.at(-1)!.executable;
  if (node.lifecycle.kind !== 'activate') throw Error('Expected manual activation');
  const child = activateResponse(original, node.id, 90001, manualResponse);
  const editor = open(child.book, original);
  const edit = valueOf(startActionEdit(editor, 0, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session,
    { ...request, description: { domain: 'spellTrap', activation } }, { slot: 0 })));
  expect(preview.revised.map(row => row.id)).toEqual([original.ref.id]);
  expect(preview.retained.map(row => row.id)).toEqual([child.ref.id]);
  const book = valueOf(publishActionEdit(editor.book, preview));
  expect(open(book, child).session.state).toEqual(child.session.state);
  expect(getBookForkReview(book, child.ref.id)).toEqual(original.ref);
});

it('keeps the evaluator of later nodes and reports wording and manual review through rejudgeBranch', () => {
  let editor = valueOf(commitBookAction(begin(), s => commitPlayerAction(s, one)));
  const request = { kind: 'manualProcedure', source: editor.session.opening.hand[0].card.instanceId } as const;
  editor = playBook(editor, request);
  const legacy = structuredClone(editor.book);
  for (const row of Object.values(legacy.nodes)) {
    row.executable.versions.evaluator = '5';
    row.historical.versions.evaluator = '5';
    row.historical.judgment.finding.reason = '以前の説明です。';
  }
  const current = open(legacy, editor);
  const edit = valueOf(startActionEdit(current, 0, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, valueOf(commitPlayerAction(edit.session, one))));
  const changed = open(valueOf(publishActionEdit(legacy, preview)), editor);
  expect(changed.session.nodes.map(row => row.executable.versions.evaluator))
    .toEqual([CURRENT_EVALUATOR_VERSION, '5', '5']);
  const later = changed.session.nodes.at(-1)!.executable.id;
  expect(preview.rejudgments[0].result.manual).toContainEqual({ nodeId: later, status: 'not-verifiable' });
  expect(preview.rejudgments[0].result.wordingOnly.map(row => row.nodeId)).toContain(later);
});

it('marks the first impossible later node and all descendants while retaining their recorded instructions', () => {
  const start = begin();
  const [monster,, spell] = start.session.opening.hand.map(row => row.card.instanceId);
  const normal = { kind: 'procedure', procedure: 'normal' } as const;
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  let editor = playBook(start, normal, { source: monster, slot: 0 });
  editor = playBook(editor, set, { source: spell, slot: 0 });
  editor = valueOf(commitBookAction(editor, s => commitPlayerAction(s, [pass, procedure])));
  const edit = valueOf(startActionEdit(editor, 0, 'replace'));
  expect(previewActionEdit(edit, startMoveDraft(set)).kind).toBe('question');
  expect(previewActionEdit(edit, answerMoveDraft(startMoveDraft(set), select('absent'))).kind).toBe('refusal');
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, set, { source: spell, slot: 1 })));
  const book = valueOf(publishActionEdit(editor.book, preview));
  const revision = valueOf(getBookRevision(book, editor.ref.id));
  const steps = revision.edit!.steps;
  expect(steps.map(row => row.status)).toEqual(['replayed', 'replayed', 'failed', 'awaiting-recheck', 'awaiting-recheck']);
  for (const row of steps.slice(3)) expect(row).toMatchObject({ blockedBy: steps[2].nodeId });
  expect(valueOf(viewBookRevision(book, editor.ref.id)).actions.flat().slice(2)
    .map(row => row.operationsApplied)).toEqual([false, false, false]);
  expect(replayBookRevision(book, editor.ref.id, editor.session.catalog, editor.session.getCard).ok).toBe(false);
  const opened = open(book, editor);
  expect(opened.session.actions).toHaveLength(1);
  expect(opened.repair?.suffix).toEqual(valueOf(viewBookRevision(book, opened.ref)).actions.slice(1));
});

it('previews recovery and replaces failed and awaiting judgments when the summon is restored', () => {
  const start = begin();
  const [monster,, spell, trap] = start.session.opening.hand.map(row => row.card.instanceId);
  const normal = { kind: 'procedure', procedure: 'normal' } as const;
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const summoned = playBook(start, normal, { source: monster, slot: 0 });
  const placed = playBook(summoned, set, { source: spell, slot: 0 });
  const original = playBook(placed, set, { source: trap, slot: 1 });
  const before = structuredClone(valueOf(viewBookRevision(original.book, original.ref)));
  expect(before.actions.flat().map(row => row.judgment.origin)).toEqual(Array(5).fill('recorded'));

  const edit = valueOf(startActionEdit(original, 0, 'replace'));
  const conflict = valueOf(prepareActionEdit(edit, play(edit.session, set, { source: spell, slot: 2 })));
  const blocked = open(valueOf(publishActionEdit(original.book, conflict)), original);
  const failed = structuredClone(valueOf(viewBookRevision(blocked.book, blocked.ref)));
  const failures = ['instance-not-in-origin', 'awaiting-recheck', 'awaiting-recheck'];
  expect(failed.actions.flat().slice(2).map(row => row.judgment.finding.code)).toEqual(failures);

  const repair = valueOf(startActionEdit(blocked, 0, 'replace'));
  const preview = valueOf(prepareActionEdit(repair, play(repair.session, normal, { source: monster, slot: 0 })));
  const repaired = open(valueOf(publishActionEdit(blocked.book, preview)), blocked);
  const current = valueOf(viewBookRevision(repaired.book, repaired.ref)).actions.flat();
  expect(current.map(row => row.operationsApplied)).toEqual(Array(5).fill(true));
  expect(preview.rejudgments[0].result.changed).toMatchObject(current.slice(2).map((row, i) => ({
    nodeId: row.nodeId,
    previous: { operationsApplied: false, judgment: { finding: { code: failures[i] } } },
    current: { operationsApplied: true, judgment: { finding: { code: 'replayed-without-judgment' } } },
  })));
  const judged = valueOf(rejudgeBookRevision(repaired.book, repaired.ref, repaired.session.catalog));
  expect(judged).toMatchObject({ changed: [], wordingOnly: [], awaitingRecheck: [] });
  expect(judged.blockedAt).toBeUndefined();
  for (const [i, row] of current.entries()) {
    const code = i < 2 ? 'move-not-evaluated' : 'replayed-without-judgment';
    expect(row.judgment).toMatchObject({ origin: 'recomputed', finding: { code, nodeId: row.nodeId } });
    if (i < 2) expect(row.judgment.finding.path).toEqual(['nodes', row.nodeId]);
  }
  expect(current[1].judgment.finding.reason).toBe(before.actions[1][0].judgment.finding.reason);
  expect(valueOf(viewBookRevision(repaired.book, blocked.ref))).toEqual(failed);
  expect(valueOf(viewBookRevision(repaired.book, original.ref))).toEqual(before);
});

it.each(['source', 'alternative'])('corrects the shared prefix from the %s and preserves both choices and closed chains', side => {
  const effect = definition(['early', 'late'].map(key => clause(key, { kind: 'choose' }, {
    choices: [{ key, kind: 'option', optionKeys: ['one', 'two'], optionLabels: { one: '一方', two: '他方' } }] })));
  const editor = begin(withEffects(scene(), effect));
  const request = { kind: 'activation', source: editor.session.opening.hand[0].card.instanceId } as const;
  const answers = { effect: effect.effectKey, options: { early: 'one', late: 'one' } };
  const activated = playBook(editor, request, answers);
  const baseline = playBook(activated, { kind: 'resolution' });
  const origin = baseline.session.nodes[0].executable.id;
  const point = valueOf(listBookChoices(baseline, origin)).find(row => row.choiceKey === 'late')!;
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  const child = playBook(commitDraft(fork.editor, answerMoveDraft(fork.draft, select('two'))), { kind: 'resolution' });
  let parent = open(child.book, baseline);
  const privateEdit = valueOf(startActionEdit(parent, 0, 'replace'));
  const privatePreview = valueOf(prepareActionEdit(privateEdit, play(privateEdit.session, request, answers)));
  expect(privatePreview.revised.map(row => row.id)).toEqual([parent.ref.id]);
  parent = open(valueOf(publishActionEdit(parent.book, privatePreview)), parent);
  const edit = valueOf(startActionEdit(side === 'source' ? parent : open(parent.book, child), 0, 'replace'));
  const corrected = play(edit.session, request, { ...answers, options: { early: 'two', late: side === 'source' ? 'one' : 'two' } });
  const result = valueOf(prepareActionEdit(edit, corrected));
  expect(result.revised.map(row => row.id)).toEqual([baseline.ref.id, child.ref.id]);
  const book = valueOf(publishActionEdit(parent.book, result));
  const newParent = open(book, parent), newChild = open(book, child);
  expect(valueOf(getBookRevision(book, newChild.ref)).parent).toEqual(newParent.ref);
  expect(newChild.session.nodes[0].executable.choiceOrigin?.nodeId).toBe(newParent.session.nodes[0].executable.id);
  for (const [path, late] of [[newParent, 'one'], [newChild, 'two']] as const) {
    const node = path.session.nodes[0].executable;
    expect(node.clauses.flatMap(row => row.choices)).toMatchObject([{ optionKey: 'two' }, { optionKey: late }]);
    expect(path.session.state.chain).toBeNull();
    expect(valueOf(getBookRevision(book, path.ref)).edit!.steps.every(s => s.status === 'replayed')).toBe(true);
  }
});

it('inserts before the first action, generating the newly needed pass in the original action group', () => {
  const start = begin();
  const [monster,, spell] = start.session.opening.hand.map(row => row.card.instanceId);
  const editor = playBook(start, { kind: 'procedure', procedure: 'normal' }, { source: monster, slot: 0 });
  const edit = valueOf(startActionEdit(editor, 0, 'insertBefore'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: spell, slot: 0 })));
  const changed = open(valueOf(publishActionEdit(editor.book, preview)), editor);
  expect(changed.session.actions.map(row => row.nodeIds.length)).toEqual([1, 2]);
  expect(valueOf(listBookRevisions(changed.book, changed.ref.id))[0]).toMatchObject({
    description: '1 番目の操作の前に挿入', change: { kind: 'insertBefore', actionIndex: 0 } });
  expect(changed.session.nodes.map(row => row.executable.lifecycle.kind)).toEqual(['procedure', 'pass', 'procedure']);
});

it('keeps a later manual move bound to the unknown card drawn by the corrected resolution', () => {
  const effect = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })]);
  const initial = begin(withEffects(scene(), effect));
  const active = playBook(initial, { kind: 'activation', source: initial.session.opening.hand[0].card.instanceId },
    { effect: effect.effectKey });
  const drawn = playBook(active, { kind: 'resolution' });
  const result = drawn.session.nodes.at(-2)!.executable.clauses[0].operations[0];
  if (result.kind !== 'draw' || result.results[0].kind !== 'unknown') throw Error('Expected unknown draw');
  const source = result.results[0].resultId;
  const manual = playBook(drawn, { kind: 'manualProcedure', source });
  const edit = valueOf(startActionEdit(manual, 1, 'replace'));
  const completed = play(edit.session, { kind: 'resolution' });
  const preview = valueOf(prepareActionEdit(edit, completed));
  const reopened = open(valueOf(publishActionEdit(manual.book, preview)), manual);
  const changed = reopened.session.nodes.at(-1)!.executable.lifecycle;
  expect(changed.kind).toBe('procedure');
  if (changed.kind !== 'procedure') throw Error('Expected manual procedure');
  const id = changed.description!.source.instanceId;
  expect(id).not.toBe(source);
  expect(reopened.session.state.cards.find(row => row.instanceId === id)?.location.zone).toBe('hand');
});

it('refuses a damaged dependent record without changing any head or requiring replay past the edit', () => {
  const original = valueOf(commitBookAction(begin(), s => commitPlayerAction(s, one)));
  const editor = valueOf(commitBookAction(original, s => commitPlayerAction(s, [pass, procedure])));
  const id = editor.session.nodes.at(-1)!.executable.id;
  const book = { ...editor.book, nodes: { ...editor.book.nodes, [id]: { ...editor.book.nodes[id],
    executable: { ...editor.book.nodes[id].executable, lifecycle: null } } as unknown as HistoryNode } };
  const edit = valueOf(startActionEdit({ ...editor, book }, 0, 'replace'));
  const before = JSON.stringify(book);
  expect(prepareActionEdit(edit, valueOf(commitPlayerAction(edit.session, one)))).toMatchObject({
    ok: false, diagnostic: { code: 'invalid-object' } });
  expect(JSON.stringify(book)).toBe(before);
});

