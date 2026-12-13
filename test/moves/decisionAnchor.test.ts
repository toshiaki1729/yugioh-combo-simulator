import { expect, it } from 'vitest';
import { readArchive, replayBranch } from '../../src/core';
import { commitDecisionFork, forkTriggerOrder, getBookArchive, getBookRevision, openBookBranch,
  prepareActionEdit, publishActionEdit, startActionEdit, startDecisionFork, undoBookAction,
  type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { beast, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { summonMaiden } from '../fixtures/trials/maiden';
import { maiden, nervedo, openTrial, resolution, terminus, vidrium }
  from '../fixtures/trials/trialBook';
import { activateScale, activateSearch, placeAndDestroy } from '../fixtures/trials/vidrium';
import { inspectAction, orderTriggers } from './chainScene';
import { select } from './draftScene';
import { instance, play } from './routeChoices';
import { playBook } from './windowForkScene';

function editAtFork(editor: BookEditor, index: number, kind: 'replace' | 'insertBefore',
  card: number) {
  const edit = valueOf(startActionEdit(editor, index, kind));
  const changed = play(edit.session, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: instance(edit.session, card), slot: 1 });
  const preview = valueOf(prepareActionEdit(edit, changed));
  const book = valueOf(publishActionEdit(editor.book, preview));
  const { catalog, getCard } = editor.session;
  const reopened = valueOf(openBookBranch(book, editor.ref.id, catalog, getCard));
  const row = valueOf(getBookRevision(book, reopened.ref));
  const set = changed.nodes.at(-1)!;
  expect(row.branch.fork).toMatchObject({
    kind: 'decision', decision: 'action', nodeId: set.executable.id,
  });
  expect(row.derivedName).toBe(set.historical.summary);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(book))))));
  expect(valueOf(replayBranch(archive, reopened.ref, catalog)).state).toEqual(reopened.session.state);
  return reopened;
}

function reverseFieldOrder() {
  const opening = openTrial([vidrium, maecenas, nervedo], [medius, beast]);
  const search = activateSearch(placeAndDestroy(opening));
  const prefix = playBook(search, resolution,
    { cards: { search: instance(search.session, terminus) } });
  const field = summonMaiden(prefix, [maiden, nervedo]);
  const index = prefix.session.actions.length;
  const reverse = valueOf(forkTriggerOrder(field, index, [1, 0]));
  return { field, index, reverse };
}

it('T51 reclassifies the trigger-order anchor when a Set replaces the shared summon on the child', () => {
  const { field, index, reverse } = reverseFieldOrder();
  const changed = editAtFork(reverse, index, 'replace', terminus);
  expect(valueOf(getBookRevision(changed.book, field.ref.id)))
    .toEqual(valueOf(getBookRevision(field.book, field.ref)));
  expect(undoBookAction(changed)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
});

it('T51 keeps the trigger-order anchor when either side changes the shared summon placement', () => {
  const { field, index, reverse } = reverseFieldOrder();
  const edit = valueOf(startActionEdit(reverse, index, 'replace'));
  const { session } = edit;
  function summon(slot: number) {
    return inspectAction(session, { kind: 'specialProcedure' }, question => {
      if (question.kind === 'source') return select(instance(session, maiden));
      if (question.kind === 'cards' || question.kind === 'operand') {
        return select(instance(session, question.clauseKey === 'discard' ? maecenas : nervedo));
      }
      if (question.kind === 'slot') {
        return select(question.candidates.filter(row => row.slot?.zone === 'monster')[slot].id);
      }
      if (question.kind === 'position') return select('attack');
    });
  }
  for (const slot of [0, 1]) {
    const replacement = orderTriggers(session, summon(slot), instance(session, nervedo),
      instance(session, maiden));
    const preview = valueOf(prepareActionEdit(edit, replacement));
    expect(preview.revised.map(ref => ref.id)).toEqual([field.ref.id, reverse.ref.id]);
    const book = valueOf(publishActionEdit(reverse.book, preview));
    const row = valueOf(getBookRevision(book, reverse.ref.id));
    expect(row.branch.fork).toMatchObject({
      kind: 'decision', decision: 'triggerOrder',
      nodeId: replacement.nodes.at(-1)!.executable.id,
    });
    const parent = valueOf(openBookBranch(book, field.ref.id, session.catalog, session.getCard));
    const again = valueOf(startActionEdit(parent, index, 'replace'));
    const corrected = orderTriggers(again.session, summon(1), instance(session, maiden),
      instance(session, nervedo));
    const next = valueOf(prepareActionEdit(again, corrected));
    expect(next.revised.map(ref => ref.id)).toEqual([field.ref.id, reverse.ref.id]);
  }
});

it('T51 moves the decision anchor, derived name and undo boundary to the inserted first action', () => {
  const original = activateScale(openTrial([vidrium, maecenas, nervedo], [medius, beast]));
  const fork = valueOf(startDecisionFork(original, 0));
  const source = instance(fork.session, vidrium);
  const replacement = play(fork.session, { kind: 'activation', source },
    { effect: 'activate-scale', slot: 4 });
  const child = valueOf(commitDecisionFork(fork, replacement));
  const inserted = editAtFork(child, 0, 'insertBefore', maecenas);
  expect(inserted.session.actions).toHaveLength(2);
  const undone = valueOf(undoBookAction(inserted));
  expect(undone.session.actions).toHaveLength(1);
  expect(undoBookAction(undone)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  expect(valueOf(getBookRevision(undone.book, original.ref.id)))
    .toEqual(valueOf(getBookRevision(original.book, original.ref)));
});
