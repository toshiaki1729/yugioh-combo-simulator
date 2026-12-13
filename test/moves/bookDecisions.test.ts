import { expect, it } from 'vitest';
import { applyNode, readArchive, replayBranch } from '../../src/core';
import { annotateBookBranch, commitDecisionFork, commitDecisionForkDraft, deleteBookBranch, forkTriggerOrder,
  getBookArchive, getBookRevision, listBookDecisions, openBookBranch, prepareActionEdit,
  publishActionEdit, startActionEdit, startDecisionFork, startMoveDraft, undoBookAction } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { beast, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { summonMaiden } from '../fixtures/trials/maiden';
import { ash, findCard, maiden, nervedo, openTrial, resolution, terminus, vidrium } from '../fixtures/trials/trialBook';
import { activateScale, activateSearch, placeAndDestroy } from '../fixtures/trials/vidrium';
import { inspectAction, orderTriggers } from './chainScene';
import { select } from './draftScene';
import { instance, play } from './routeChoices';
import { activateResponse, checkLanding, playBook } from './windowForkScene';

function openHand() {
  return openTrial([vidrium, maecenas, nervedo], [medius, beast]);
}

it('links the decision origin to the corrected parent after an intervening annotation revision', () => {
  const start = openHand();
  const { catalog, getCard } = start.session;
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const source = instance(start.session, maecenas);
  const prefix = playBook(start, set, { source, slot: 2 });
  const parent = checkLanding(playBook(activateScale(prefix), resolution));
  const fork = valueOf(startDecisionFork(parent, 1));
  const scale = { kind: 'activation', source: instance(start.session, vidrium) } as const;
  const child = valueOf(commitDecisionFork(fork, play(fork.session, scale,
    { effect: 'activate-scale', slot: 4 })));
  const annotated = valueOf(annotateBookBranch(child.book, parent.ref.id,
    { kind: 'breakdown', text: 'なし' }));
  const opened = valueOf(openBookBranch(annotated, parent.ref.id, catalog, getCard));
  expect(opened.ref).not.toEqual(parent.ref);
  const edit = valueOf(startActionEdit(opened, 0, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, set, { source, slot: 3 })));
  const book = valueOf(publishActionEdit(annotated, preview));
  const corrected = valueOf(openBookBranch(book, parent.ref.id, catalog, getCard));
  const row = valueOf(getBookRevision(book, child.ref.id));
  expect(row.parent).toEqual(corrected.ref);
  expect(row.branch.fork).toMatchObject({ kind: 'decision',
    originNodeId: corrected.session.actions[1].nodeIds.at(-1) });
  expect(valueOf(openBookBranch(book, child.ref.id, catalog, getCard)).session.actions).toHaveLength(2);
});

it('T3-R02 corrects the shared summon in both orders and refuses a lost trigger group', () => {
  const search = activateSearch(placeAndDestroy(openHand()));
  const prefix = playBook(search, resolution, { cards: { search: instance(search.session, terminus) } });
  const field = summonMaiden(prefix, [maiden, nervedo]);
  const index = prefix.session.actions.length;
  const reverse = valueOf(forkTriggerOrder(field, index, [1, 0]));
  const { catalog, getCard } = field.session;
  const opened = valueOf(openBookBranch(reverse.book, field.ref.id, catalog, getCard));
  const edit = valueOf(startActionEdit(opened, index, 'replace'));
  const { session } = edit;
  const action = inspectAction(session, { kind: 'specialProcedure' }, question => {
    if (question.kind === 'source') return select(instance(session, maiden));
    if (question.kind === 'cards' || question.kind === 'operand') {
      return select(instance(session, question.clauseKey === 'discard' ? maecenas : nervedo));
    }
    if (question.kind === 'slot') return select(question.candidates.filter(c => c.slot?.zone === 'monster')[1].id);
    if (question.kind === 'position') return select('attack');
  });
  const replacement = orderTriggers(session, action, instance(session, maiden), instance(session, nervedo));
  const preview = valueOf(prepareActionEdit(edit, replacement));
  expect(preview.revised.map(row => row.id).sort()).toEqual([field.ref.id, reverse.ref.id].sort());
  const book = JSON.parse(JSON.stringify(valueOf(publishActionEdit(opened.book, preview))));
  const read = valueOf(readArchive(valueOf(getBookArchive(book))));
  expect(read.diagnostics).toEqual([]);
  const parent = valueOf(openBookBranch(book, field.ref.id, catalog, getCard));
  const child = valueOf(openBookBranch(book, reverse.ref.id, catalog, getCard));
  const row = valueOf(getBookRevision(book, child.ref));
  expect(row.parent).toEqual(parent.ref);
  expect(row.branch.fork).toMatchObject({ decision: 'triggerOrder',
    originNodeId: parent.session.actions[index].nodeIds.at(-1),
    nodeId: child.session.actions[index].nodeIds.at(-1) });
  for (const editor of [parent, child]) {
    const id = editor.session.actions[index].nodeIds.at(-1)!;
    const { lifecycle, clauses } = editor.book.nodes[id].executable;
    if (lifecycle.kind !== 'procedure') throw Error('missing summon');
    expect(lifecycle.triggerOrder?.map(trigger => trigger.effect.konamiId))
      .toEqual(editor === parent ? [maiden, nervedo] : [nervedo, maiden]);
    expect(clauses).toEqual(replacement.nodes.at(-1)!.executable.clauses);
    expect(findCard(editor, maiden).location).toMatchObject({ zone: 'monster', slot: 1 });
    expect(valueOf(replayBranch(read, editor.ref, catalog)).state).toEqual(editor.session.state);
  }
  const original = structuredClone(opened.book);
  const set = play(session, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: instance(session, terminus), slot: 1 });
  expect(prepareActionEdit(edit, set)).toMatchObject({ ok: false });
  expect(opened.book).toEqual(original);
});

it('T3-R01 rejects identical re-entry with fresh IDs and accepts another placement through the draft', () => {
  const original = activateScale(openHand());
  const snapshot = structuredClone(original.book);
  const fork = valueOf(startDecisionFork(original, 0));
  const source = instance(fork.session, vidrium);
  const request = { kind: 'activation', source } as const;
  expect(commitDecisionForkDraft(fork, startMoveDraft(request)).kind).toBe('question');
  function choose(slot: number) {
    const { draft } = inspectAction(fork.session, request, question => {
      if (question.kind === 'slot') return select(question.candidates.find(row =>
        row.slot?.zone === 'spellTrap' && row.slot.slot === slot)!.id);
      if (question.kind === 'effect') return select(question.candidates.find(row =>
        row.effect?.effectKey === 'activate-scale')!.id);
    });
    return commitDecisionForkDraft(fork, draft);
  }
  expect(choose(0)).toMatchObject({ kind: 'refusal', diagnostic: { code: 'decision-unchanged' } });
  expect(original.book).toEqual(snapshot);
  const other = choose(4);
  if (other.kind !== 'complete') throw Error(JSON.stringify(other));
  const { editor } = other;
  const node = editor.session.nodes[0].executable;
  expect(valueOf(getBookRevision(editor.book, editor.ref)).branch.fork).toEqual({
    kind: 'decision', decision: 'action', nodeId: node.id, originNodeId: original.session.nodes[0].executable.id,
  });
  expect(valueOf(applyNode(fork.session.state, node, fork.session.catalog, 'commit'))).toEqual(editor.session.state);
  expect(undoBookAction(editor)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  const parent = valueOf(openBookBranch(editor.book, original.ref.id, editor.session.catalog, editor.session.getCard));
  expect(undoBookAction(parent)).toMatchObject({ ok: false, diagnostic: { code: 'undo-shared-action' } });
  const deleted = valueOf(deleteBookBranch(editor.book, editor.ref.id));
  expect(deleted.nodes).toEqual(snapshot.nodes);
  expect(deleted.heads).toEqual(snapshot.heads);
  expect(original.book).toEqual(snapshot);
});

it('T3-R01 rejects the same hand release and a missing discard without changing the opening', () => {
  const first = summonMaiden(openHand(), [maiden]);
  const fork = valueOf(startDecisionFork(first, 0));
  const { session } = fork;
  const saved = structuredClone(session.state);
  const original = first.session.nodes[0].executable;
  const request = { kind: 'specialProcedure' } as const;
  const source = instance(session, maiden);
  const answers = { source, slot: 0, cards: { discard: instance(session, maecenas),
    'special-summon': instance(session, nervedo) }, trigger: { source, effect: 'set-spell-trap' } };
  const same = play(session, request, answers);
  expect(commitDecisionFork(fork, same)).toMatchObject({ ok: false, diagnostic: { code: 'decision-unchanged' } });
  expect(session.state).toEqual(saved);
  expect(valueOf(applyNode(session.state, original, session.catalog, 'commit'))).toEqual(first.session.actions[1].before);
  const invalid = { ...original, clauses: original.clauses.slice(1) };
  expect(applyNode(session.state, invalid, session.catalog, 'commit')).toMatchObject({ ok: false });
  expect(session.state).toEqual(saved);
});

it('T3-R02 only reorders the simultaneous triggers and refuses duplicate, unchanged and non-author decisions', () => {
  const search = activateSearch(placeAndDestroy(openHand()));
  const prefix = playBook(search, resolution, { cards: { search: instance(search.session, terminus) } });
  const field = summonMaiden(prefix, [maiden, nervedo]);
  const index = prefix.session.actions.length;
  const original = structuredClone(field.book);
  const { catalog, getCard } = field.session;
  const choices = listBookDecisions(field);
  expect(choices.find(row => row.actionIndex === index)?.triggers).toMatchObject([
    { index: 0, isOwn: true, effect: { konamiId: maiden } },
    { index: 1, isOwn: true, effect: { konamiId: nervedo } },
  ]);
  const rejected = { ok: false, diagnostic: { code: 'decision-unavailable' } };
  const response = activateResponse(field, field.session.nodes.at(-1)!.executable.id, ash);
  const copy = structuredClone(response.book);
  expect(startDecisionFork(response, response.session.actions.length - 1)).toMatchObject(rejected);
  expect(response.book).toEqual(copy);
  expect(startDecisionFork(field, 1)).toMatchObject(rejected);
  expect(startDecisionFork(field, field.session.actions.length)).toMatchObject(rejected);
  expect(forkTriggerOrder(field, 0, [1, 0])).toMatchObject(rejected);
  expect(forkTriggerOrder(field, index, [0, 1])).toMatchObject({ ok: false, diagnostic: { code: 'decision-unchanged' } });
  for (const order of [[0, 0], [1], [0, 2]]) {
    expect(forkTriggerOrder(field, index, order)).toMatchObject({ ok: false, diagnostic: { code: 'decision-order-invalid' } });
    expect(field.book).toEqual(original);
  }
  expect(startDecisionFork(field, index + 1)).toMatchObject(rejected);
  const reverse = valueOf(forkTriggerOrder(field, index, [1, 0]));
  const { book, ref } = reverse;
  const row = valueOf(getBookRevision(book, ref));
  const [pass, changed] = row.actions[index];
  const [shared, origin] = field.session.actions[index].nodeIds;
  expect(pass).toBe(shared);
  expect(row.branch.fork).toEqual({ kind: 'decision', decision: 'triggerOrder', nodeId: changed, originNodeId: origin });
  const node = book.nodes[changed].executable;
  expect(node.clauses).toEqual(book.nodes[origin].executable.clauses);
  const state = valueOf(applyNode(prefix.session.state, book.nodes[pass].executable, catalog));
  const before = structuredClone(state);
  expect(valueOf(applyNode(state, node, catalog, 'commit'))).toEqual(reverse.session.state);
  const lifecycle = node.lifecycle;
  if (lifecycle.kind !== 'procedure' || !lifecycle.triggerOrder) throw Error('missing trigger order');
  const trigger = lifecycle.triggerOrder[0];
  const duplicate = { ...node, lifecycle: { ...lifecycle, triggerOrder: [trigger, trigger] } };
  expect(applyNode(state, duplicate, catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: 'trigger-order-invalid' },
  });
  expect(state).toEqual(before);
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(book))))));
  expect(read.diagnostics).toEqual([]);
  expect(valueOf(replayBranch(read, ref, catalog)).state).toEqual(reverse.session.state);
  expect(valueOf(openBookBranch(book, field.ref.id, catalog, getCard)).session.state).toEqual(field.session.state);
  expect(field.book).toEqual(original);
  const fork = valueOf(startDecisionFork(reverse, index));
  const again = inspectAction(fork.session, { kind: 'specialProcedure' }, question => {
    if (question.kind === 'source') return select(instance(fork.session, maiden));
    if (question.kind === 'cards' || question.kind === 'operand') {
      return select(instance(fork.session, question.clauseKey === 'discard' ? maecenas : nervedo));
    }
    if (question.kind === 'slot') return select(question.candidates[0].id);
    if (question.kind === 'position') return select('attack');
  });
  const duplicateOrder = orderTriggers(fork.session, again, instance(fork.session, nervedo), instance(fork.session, maiden));
  expect(commitDecisionFork(fork, duplicateOrder)).toMatchObject({ ok: false, diagnostic: { code: 'decision-unchanged' } });
});

it('keeps a decision branch editable when T51 replaces its first action with another card', () => {
  const original = activateScale(openTrial([vidrium, maecenas, medius], [nervedo, beast]));
  const fork = valueOf(startDecisionFork(original, 0));
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const branch = valueOf(commitDecisionFork(fork, play(fork.session, set,
    { source: instance(fork.session, maecenas), slot: 0 })));
  const edit = valueOf(startActionEdit(branch, 0, 'replace'));
  const replacement = play(edit.session, { kind: 'procedure', procedure: 'normal' },
    { source: instance(edit.session, medius), slot: 0 });
  const preview = valueOf(prepareActionEdit(edit, replacement));
  const book = valueOf(publishActionEdit(branch.book, preview));
  const reopened = valueOf(openBookBranch(book, branch.ref.id, branch.session.catalog, branch.session.getCard));
  expect(valueOf(getBookRevision(book, reopened.ref)).branch.fork).toMatchObject({
    kind: 'decision', nodeId: reopened.session.nodes[0].executable.id,
  });
  expect(valueOf(getBookRevision(book, reopened.ref)).derivedName).toBe(replacement.nodes[0].historical.summary);
  expect(undoBookAction(reopened)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  expect(valueOf(getBookRevision(book, original.ref))).toEqual(valueOf(getBookRevision(original.book, original.ref)));
});
