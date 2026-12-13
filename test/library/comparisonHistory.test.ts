import { expect, it } from 'vitest';
import { branchKey } from '../../src/core';
import { readLibrary, recordKey } from '../../src/library';
import {
  BASELINE_BRANCH_ID, annotateBookBranch, compareBookBranch, createRouteBook, getBookRevision,
  openBookBranch, prepareActionEdit, publishActionEdit, recordBookLanding, startActionEdit,
  startBookFork, type BookBranchRef, type RouteBook,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { play } from '../moves/routeChoices';
import { scene } from '../moves/scene';
import { playBook } from '../moves/windowForkScene';
import { roundTrip } from './roundTrip';

const { deck, opening, catalog, getCard } = scene();
const [monster,, spell, trap] = opening.hand.map(row => row.card.instanceId);
const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;

function forkAfterSummon(initialNote?: string) {
  const empty = valueOf(createRouteBook(deck, opening, catalog));
  const start = valueOf(openBookBranch(empty, BASELINE_BRANCH_ID, catalog, getCard));
  const summoned = playBook(start, { kind: 'procedure', procedure: 'normal' },
    { source: monster, slot: 0 });
  const landed = valueOf(recordBookLanding(summoned));
  const book = initialNote === undefined ? landed.book : valueOf(annotateBookBranch(
    landed.book, BASELINE_BRANCH_ID, { kind: 'breakdown', text: initialNote }));
  const child = valueOf(startBookFork(book, BASELINE_BRANCH_ID, {
    kind: 'window', nodeId: summoned.session.nodes[0].executable.id,
    windowId: summoned.session.state.window!.id,
  }, catalog, getCard));
  return playBook(child, set, { source: spell, slot: 0 });
}

function damageRevision(book: RouteBook, ref: BookBranchRef) {
  const { records, id } = roundTrip(book, catalog);
  const key = recordKey('branch', id, branchKey(ref));
  const library = readLibrary({ ...records, [key]: '{' });
  expect(library.problems).toContainEqual(expect.objectContaining({
    code: 'branch-unavailable', path: ['records', key],
  }));
  return library.routes[0].book;
}

it.each([
  { original: undefined, next: 'A', operation: 'added' },
  { original: 'A', next: 'B', operation: 'changed' },
  { original: 'A', next: '', operation: 'explicitly cleared' },
])('omits the effective baseline note when the revision that $operation it is unreadable',
  ({ original, next }) => {
    const child = valueOf(recordBookLanding(forkAfterSummon(original)));
    const pinned = valueOf(getBookRevision(child.book, BASELINE_BRANCH_ID)).branch;
    const updated = valueOf(annotateBookBranch(child.book, BASELINE_BRANCH_ID,
      { kind: 'breakdown', text: next }));
    const intermediate = valueOf(openBookBranch(updated, BASELINE_BRANCH_ID, catalog, getCard));
    const advanced = playBook(intermediate, set, { source: trap, slot: 1 });
    const control = valueOf(compareBookBranch(advanced.book, child.ref));
    expect(control.baselineChanged).toBe(true);
    expect(control.before?.breakdown).toBe(next);
    expect(control.before?.availability.breakdown).toBe('derived');
    expect(control.interruptions.before).toBe(next);
    expect(control.incomplete).toBeUndefined();

    const damaged = damageRevision(advanced.book, intermediate.ref);
    const result = valueOf(compareBookBranch(damaged, child.ref));
    expect(result.baseline).toEqual({ id: pinned.id, revision: pinned.revision, tip: pinned.tip });
    expect(result.before?.status).toBe('landed');
    expect(result.before?.breakdown).toBeUndefined();
    expect(result.before?.availability.breakdown).toBe('unavailable');
    expect(result.interruptions.before).toBeUndefined();
    expect(result.incomplete?.code).toBe('comparison-incomplete');
  });

it('does not substitute an older landing when the blocked branch loses its previous landing', () => {
  const last = playBook(forkAfterSummon(), set, { source: trap, slot: 1 });
  const earlier = valueOf(recordBookLanding(last));
  const noted = valueOf(annotateBookBranch(earlier.book, earlier.ref.id,
    { kind: 'breakdown', text: 'A' }));
  const previous = valueOf(openBookBranch(noted, earlier.ref.id, catalog, getCard));
  const edit = valueOf(startActionEdit(previous, 1, 'replace'));
  const replacement = play(edit.session, set, { source: trap, slot: 0 });
  const prepared = valueOf(prepareActionEdit(edit, replacement));
  const corrected = valueOf(publishActionEdit(noted, prepared));
  const control = valueOf(compareBookBranch(corrected, previous.ref.id));
  expect(control.after.status).toBe('blocked');
  expect(control.after.previousLanding).toMatchObject({
    ref: previous.ref, landing: { interruptionDetails: ['A'] },
  });
  expect(control.incomplete).toBeUndefined();

  const damaged = damageRevision(corrected, previous.ref);
  expect(valueOf(getBookRevision(damaged, earlier.ref)).landing?.interruptionDetails).toEqual([]);
  const result = valueOf(compareBookBranch(damaged, previous.ref.id));
  expect(result.after.status).toBe('blocked');
  expect(result.after.previousLanding).toBeUndefined();
  expect(result.after.availability.previousLanding).toBe('unavailable');
  expect(result.incomplete?.code).toBe('comparison-incomplete');
});
