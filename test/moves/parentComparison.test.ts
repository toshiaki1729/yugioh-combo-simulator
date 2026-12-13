import { beforeAll, expect, it } from 'vitest';
import { getArchivedLanding, replayBranch } from '../../src/core';
import { BASELINE_BRANCH_ID, commitDecisionFork, compareBookBranch, getBookArchive, getBookBranchName, getBookRevision,
  openBookBranch, prepareActionEdit, publishActionEdit, startActionEdit, startBookFork,
  startDecisionFork, type BookBranchRef, type BookEditor, type RouteBook } from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { academy, beast, fineMelt, graflare, litera, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { runTerminus } from '../fixtures/trials/terminus';
import { droll, findCard, nervedo, openTrial, resolution, terminus, vidrium } from '../fixtures/trials/trialBook';
import { activateScale } from '../fixtures/trials/vidrium';
import { instance, play } from './routeChoices';
import { checkLanding, playBook } from './windowForkScene';

let trial: ReturnType<typeof runTerminus>;
beforeAll(() => { trial = runTerminus(); });

function readChild(editor: BookEditor, book: RouteBook = editor.book, expectedParent?: BookBranchRef) {
  const { ref, session } = editor;
  const restored = JSON.parse(JSON.stringify(book));
  const child = valueOf(openBookBranch(restored, ref.id, session.catalog, session.getCard));
  const read = readSaved(valueOf(getBookArchive(restored)));
  const replay = valueOf(replayBranch(read, child.ref, session.catalog));
  expect(replay.state).toEqual(child.session.state);
  const tip = read.nodes[read.index.nodeIds.indexOf(replay.branch.tip)];
  const landing = getArchivedLanding(valueOf(tip.historical), replay.branch);
  expect(landing).toEqual(child.session.nodes.at(-1)!.historical.landing);
  const parent = valueOf(compareBookBranch(restored, child.ref, 'parent'));
  expect(landing?.parent).toEqual(parent.baseline);
  expect(parent.before?.ref).toEqual(expectedParent ?? valueOf(getBookRevision(restored, child.ref)).parent);
  return { child, parent, baseline: valueOf(compareBookBranch(restored, child.ref, 'baseline')) };
}

it('T2-R07 T2-C04 T2-C05 compares Droll with the Vidrium parent and separately with the Medius baseline', () => {
  const { first, second } = trial;
  const { child, parent, baseline } = readChild(second.droll);
  const source = valueOf(getBookRevision(child.book, second.baseline.ref));
  expect(parent.baseline).toEqual({ ...second.baseline.ref, tip: source.branch.tip });
  expect(parent.before?.name).toEqual(getBookBranchName(source));
  expect(parent.baselineChanged).toBe(false);
  expect(parent.missingLanding).toBeUndefined();
  expect(baseline.before?.ref).toEqual(first.baseline.ref);
  expect(baseline.before?.name).toBe(getBookBranchName(valueOf(getBookRevision(child.book, first.baseline.ref))));
  expect(parent.after.reply).toMatchObject({ konamiId: droll, nodeId: source.actions[1].at(-1) });
  for (const comparison of [parent, baseline]) {
    const isParent = comparison === parent;
    expect(comparison.interruptions).toEqual({ before: '墓地のメセナ②', after: 'なし（メセナを温存）' });
    expect(comparison.differences?.zones.map(zone => zone.zone).sort()).toEqual(['graveyard', 'hand']);
    expect(comparison.differences?.manualNodeIds).toEqual({ added: [], removed: [] });
    expect(comparison.hand?.reserved).toEqual({ added: [], removed: [] });
    for (const key of ['removed', 'added'] as const) {
      const cards = comparison.hand!.available[key];
      const removed = isParent ? [graflare, litera] : [medius, graflare, litera];
      const added = isParent ? [maecenas] : [maecenas, vidrium];
      expect(cards.map(card => card.identity)).toEqual((key === 'removed' ? removed : added)
        .map(konamiId => ({ kind: 'known', konamiId })));
    }
    for (const side of ['before', 'after'] as const) {
      const cards = comparison[side]!.landing!.cards;
      const inHand = cards.filter(card => card.location.zone === 'hand');
      const expected = side === 'before' ? [beast, isParent ? vidrium : medius, graflare, litera] : [beast, vidrium, maecenas];
      expect(inHand).toHaveLength(expected.length);
      expect(inHand.map(card => card.identity)).toEqual(expect.arrayContaining(
        expected.map(konamiId => ({ kind: 'known', konamiId }))));
      expect(comparison.followUps[side]?.cards).toEqual(cards.filter(card => card.owner === 'self' && card.use !== 'reserved'));
      expect(comparison.followUps[side]?.unusedEffects?.some(row =>
        row.effect.konamiId === academy && row.effect.effectKey === 'declare-and-search')).toBe(side === 'after');
    }
  }
  const reopened = valueOf(openBookBranch(child.book, source.branch.id, child.session.catalog, child.session.getCard));
  expect(reopened.session.state).toEqual(second.baseline.session.state);
  const extended = activateScale(reopened);
  const retained = readChild(child, extended.book).parent;
  expect(retained.baselineChanged).toBe(true);
  expect(retained.before).toEqual(parent.before);
  expect(retained.after).toEqual(parent.after);
});

function correctParentOnly() {
  const { child, parent } = readChild(trial.second.droll);
  const source = valueOf(openBookBranch(child.book, trial.second.baseline.ref.id, child.session.catalog, child.session.getCard));
  const edit = valueOf(startActionEdit(source, source.session.actions.length - 1, 'replace'));
  const plan = valueOf(prepareActionEdit(edit, play(edit.session, resolution, { slot: 1 })));
  expect(plan.revised.map(row => row.id)).toEqual([source.ref.id]);
  const book = valueOf(publishActionEdit(child.book, plan));
  const corrected = valueOf(openBookBranch(book, source.ref.id, child.session.catalog, child.session.getCard));
  expect(findCard(corrected, fineMelt).location).toMatchObject({ zone: 'monster', slot: 1 });
  return { child, parent, book, corrected };
}

it('keeps the recorded parent revision after correcting only the parent with T51', () => {
  const { child, parent, book, corrected } = correctParentOnly();
  const result = readChild(child, book).parent;
  expect(result.before?.ref).not.toEqual(corrected.ref);
  expect(result).toEqual({ ...parent, baselineChanged: true });
});

it('pins the current parent when recording a nested landing again after a parent-only correction', () => {
  const { child, book, corrected } = correctParentOnly();
  const reopened = readChild(child, book).child;
  const landed = checkLanding(reopened);
  const { parent } = readChild(landed, landed.book, corrected.ref);
  expect(parent.baseline).toEqual({ ...corrected.ref, tip: corrected.session.nodes.at(-1)!.executable.id });
  expect(parent.baselineChanged).toBe(false);
  expect(valueOf(getBookRevision(landed.book, landed.ref)).parent).toEqual(trial.second.baseline.ref);
});

it('pins the revised non-baseline parent and excludes the shared Set from a joint correction', () => {
  const start = openTrial([vidrium, maecenas, nervedo], [medius, beast]);
  const baseline = checkLanding(playBook(activateScale(start), resolution));
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const first = valueOf(startDecisionFork(baseline, 0));
  const source = instance(first.session, maecenas);
  const placed = valueOf(commitDecisionFork(first, play(first.session, set, { source, slot: 2 })));
  const original = checkLanding(playBook(activateScale(placed), resolution));
  const second = valueOf(startDecisionFork(original, 1));
  const scale = { kind: 'activation', source: instance(second.session, vidrium) } as const;
  const alternative = valueOf(commitDecisionFork(second,
    play(second.session, scale, { effect: 'activate-scale', slot: 4 })));
  const child = checkLanding(playBook(alternative, resolution));
  const opened = valueOf(openBookBranch(child.book, original.ref.id, child.session.catalog, child.session.getCard));
  const edit = valueOf(startActionEdit(opened, 0, 'replace'));
  const plan = valueOf(prepareActionEdit(edit, play(edit.session, set, { source, slot: 3 })));
  expect(plan.revised.map(row => row.id)).toEqual([original.ref.id, child.ref.id]);
  const book = valueOf(publishActionEdit(child.book, plan));
  const { parent } = readChild(child, book);
  const { id, revision, tip } = valueOf(getBookRevision(book, original.ref.id)).branch;
  expect(parent.baseline).toEqual({ id, revision, tip });
  expect(parent.baselineChanged).toBe(false);
  expect(parent.differences?.zones).toMatchObject([{ zone: 'spellTrap',
    removed: [{ identity: { konamiId: vidrium }, location: { slot: 0 } }],
    added: [{ identity: { konamiId: vidrium }, location: { slot: 4 } }],
  }]);
  expect(valueOf(compareBookBranch(book, child.ref, 'parent')).before?.ref).toEqual(original.ref);
});

it('uses one reference for a direct fork when T51 revises both the baseline and its child', () => {
  const { child, parent } = readChild(trial.first.droll);
  const source = valueOf(openBookBranch(child.book, BASELINE_BRANCH_ID, child.session.catalog, child.session.getCard));
  const edit = valueOf(startActionEdit(source, 0, 'replace'));
  const changed = play(edit.session, { kind: 'activation', source: instance(edit.session, terminus) },
    { effect: 'send-and-search', slot: 0 });
  const plan = valueOf(prepareActionEdit(edit, changed));
  const book = valueOf(publishActionEdit(child.book, plan));
  const revised = readChild(child, book);
  expect(revised.parent).toEqual(revised.baseline);
  expect(revised.parent.before?.ref.revision).not.toBe(source.ref.revision);
  expect(valueOf(compareBookBranch(book, child.ref, 'parent'))).toEqual({
    ...parent, baselineChanged: true, replies: [],
  });
});

it('reports a missing parent landing without falling back to a baseline at the same tip', () => {
  const opened = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  const baseline = checkLanding(playBook(opened, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: instance(opened.session, terminus), slot: 0 }));
  const { catalog, getCard, nodes, state } = baseline.session;
  const point = { kind: 'window', nodeId: nodes.at(-1)!.executable.id, windowId: state.window!.id } as const;
  const branch = valueOf(startBookFork(baseline.book, BASELINE_BRANCH_ID, point, catalog, getCard));
  const fork = valueOf(startBookFork(branch.book, branch.ref.id, point, catalog, getCard));
  const landed = checkLanding(fork);
  const result = readChild(landed);
  expect(result.parent.baseline).toEqual({ ...branch.ref, tip: point.nodeId });
  expect(result.parent.missingLanding?.code).toBe('comparison-no-landing');
  expect(result.parent.before?.status).toBe('editing');
  expect(result.parent.differences).toBeUndefined();
  expect(result.parent.hand).toBeUndefined();
  expect(result.baseline.before?.ref).toEqual(baseline.ref);
  expect(result.baseline.differences?.zones).toEqual([]);
  const source = valueOf(openBookBranch(landed.book, branch.ref.id, catalog, getCard));
  const continued = playBook(source, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: instance(source.session, academy), slot: 1 });
  expect(continued.ref).not.toEqual(branch.ref);
  expect(readChild(landed, continued.book).parent).toEqual({ ...result.parent, baselineChanged: true });
});
