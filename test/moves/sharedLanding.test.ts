import { expect, it } from 'vitest';
import { branchKey, createRouteArchive, getArchivedLanding, projectLanding, replayBranch, type Branch, type RouteArchive } from '../../src/core';
import { BASELINE_BRANCH_ID, commitBareProcedure, commitBookAction, commitPlayerAction, createRouteBook, getBookArchive, getBookRevision,
  getRouteArchive, getRouteStatus, openBookBranch, recordBookLanding, recordLanding, startBookFork, startWindowFork,
  undoBookAction, undoPlayerAction, viewBookRevision } from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { catalog, db, monster, scene, spellTrap } from './scene';

const initial = scene();
const summoned = valueOf(commitBareProcedure(initial, { kind: 'normal',
  card: initial.opening.hand[0].card.instanceId, destination: monster(0), materials: [] }));
const point = { kind: 'window', nodeId: summoned.nodes[0].executable.id, windowId: summoned.state.window!.id } as const;
const child = { id: 'branch:child', revision: '1' } as const;
const set = { kind: 'spellTrapSet', card: initial.opening.hand[2].card.instanceId, destination: spellTrap(0) } as const;

it('keeps a shared premise when one branch also writes it in its landing notes', () => {
  const data = { ...catalog, evidence: [{ id: 'basis', kind: 'application' as const, url: 'urn:test:premise',
    context: initial.deck.context, derivedFrom: [], premises: [], isUnconfirmed: true, sourceRevision: '1' }] };
  const book = valueOf(createRouteBook(initial.deck, initial.opening, data));
  const start = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, data, db.getCard));
  const first = valueOf(commitBookAction(start, session => commitPlayerAction(session, [({ nextId }) => {
    const instanceId = nextId('instance');
    return { summary: 'test', checked: 'test', lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
      premises: [{ kind: 'introduce', cards: [{ instanceId, owner: 'opponent', identity: { kind: 'anonymous', attributes: {} },
        location: { zone: 'hand', player: 'opponent' } }], assumptions: [], evidenceIds: [] },
      { kind: 'assumeAttributes', instanceId, attributes: { kinds: ['trap'] }, assumptions: ['shared premise'], evidenceIds: ['basis'] }] };
  }])));
  const key = branchKey(first.ref);
  const original = first.book.revisions[key];
  const annotated = { ...first.book, revisions: { ...first.book.revisions, [key]: { ...original,
    branch: { ...original.branch, notes: { interruptionDetails: [], unresolved: ['first only', 'shared premise'] } } } } };
  const baseline = valueOf(recordBookLanding(valueOf(openBookBranch(annotated, first.ref.id, data, db.getCard))));
  const fork = valueOf(startBookFork(baseline.book, baseline.ref.id, { kind: 'window',
    nodeId: first.session.nodes[0].executable.id, windowId: first.session.state.window!.id }, data, db.getCard));
  const child = valueOf(recordBookLanding(fork));
  const archived = archivedViews(valueOf(getBookArchive(child.book)));
  expect(archived.map(row => row?.unresolved)).toEqual([['first only', 'shared premise'], ['shared premise']]);
});

it('keeps shared-tip notes, viewers and landing membership through the book and archive interchange', () => {
  const book = valueOf(createRouteBook(initial.deck, initial.opening, catalog));
  const opened = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, db.getCard));
  const baseline = valueOf(recordBookLanding(valueOf(commitBookAction(opened, session => commitBareProcedure(session, {
    kind: 'normal', card: initial.opening.hand[0].card.instanceId, destination: monster(0), materials: [],
  })))));
  const child = valueOf(startBookFork(baseline.book, baseline.ref.id, point, catalog, db.getCard));
  const before = valueOf(viewBookRevision(child.book, baseline.ref)).landing;
  const fork = valueOf(getBookRevision(child.book, child.ref));
  const notes = { interruptionDetails: ['child\nonly'], unresolved: ['one condition'], stopReason: 'child only' };
  const annotated = { ...child.book, revisions: { ...child.book.revisions, [branchKey(child.ref)]: {
    ...fork, branch: { ...fork.branch, notes, landingViewer: 'opponent' as const },
  } } };
  const landed = valueOf(recordBookLanding(valueOf(openBookBranch(annotated, child.ref.id, catalog, db.getCard))));
  const empty = valueOf(startBookFork(landed.book, baseline.ref.id, point, catalog, db.getCard));
  const archive = valueOf(getBookArchive(empty.book));
  const rebuilt = valueOf(createRouteArchive(archive.branches[0], archive, archive.branches.slice(1)));
  for (const saved of [archive, rebuilt]) {
    expect(archivedViews(saved)).toEqual([before, landed.session.nodes.at(-1)!.historical.landing, undefined]);
    expect(archivedViews(saved)[1]).toMatchObject({ ...notes, viewer: 'opponent' });
  }
  const extended = valueOf(commitBookAction(valueOf(openBookBranch(empty.book, child.ref.id, catalog, db.getCard)),
    session => commitBareProcedure(session, set)));
  const undone = valueOf(undoBookAction(extended));
  const afterUndo = valueOf(getBookArchive(undone.book));
  expect(archivedViews(afterUndo)).toEqual([...archivedViews(archive), undefined]);
  expect(valueOf(viewBookRevision(undone.book, undone.ref)).landing).toBeUndefined();
  expect(valueOf(viewBookRevision(undone.book, landed.ref)).landing).toMatchObject({ ...notes, viewer: 'opponent' });
});

it('keeps the recorded baseline comparison when later landings share the same node', () => {
  const book = valueOf(createRouteBook(initial.deck, initial.opening, catalog));
  const opened = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, db.getCard));
  const baseline = valueOf(recordBookLanding(valueOf(commitBookAction(opened, session => commitBareProcedure(session,
    { kind: 'normal', card: initial.opening.hand[0].card.instanceId, destination: monster(0), materials: [] })))));
  const first = valueOf(recordBookLanding(valueOf(startBookFork(baseline.book, baseline.ref.id, point, catalog, db.getCard))));
  const continued = valueOf(commitBookAction(valueOf(openBookBranch(first.book, baseline.ref.id, catalog, db.getCard)),
    session => commitBareProcedure(session, set)));
  const second = valueOf(recordBookLanding(valueOf(startBookFork(continued.book, continued.ref.id, point, catalog, db.getCard))));
  const old = valueOf(viewBookRevision(second.book, first.ref)).landing!;
  const latest = valueOf(viewBookRevision(second.book, second.ref)).landing!;
  expect(old.baseline).toEqual({ ...baseline.ref, tip: point.nodeId });
  expect(latest.baseline).toEqual({ ...continued.ref, tip: continued.session.nodes.at(-1)!.executable.id });
  expect(valueOf(viewBookRevision(second.book, old.baseline!)).landing).toEqual(baseline.session.nodes.at(-1)!.historical.landing);
});

function archivedViews(archive: RouteArchive) {
  const read = readSaved(archive);
  return read.branches.map(result => {
    const branch = valueOf(result);
    const view = valueOf(read.nodes.find(row => row.historical.ok && row.historical.value.nodeId === branch.tip)!.historical);
    return getArchivedLanding(view, branch);
  });
}

it.each([false, true])('preserves shared-tip ownership and legacy annotations with baseline landing %s', hasLanding => {
  const source = valueOf(getRouteArchive(hasLanding ? valueOf(recordLanding(summoned)) : summoned));
  if (hasLanding) {
    const landing = source.nodes[0].historical.landing!;
    source.nodes[0].historical.landing = { ...landing, stopReason: 'baseline only',
      unresolved: ['baseline condition'], interruptionDetails: ['baseline detail'] };
  }
  const [before] = archivedViews(source);
  const fork = valueOf(startWindowFork(source, source.index.baseline, child, point, catalog, db.getCard));
  expect.soft(archivedViews(valueOf(getRouteArchive(fork)))).toEqual([before, undefined]);
  const landed = valueOf(recordLanding(fork));
  expect.soft(archivedViews(valueOf(getRouteArchive(landed)))).toEqual([before, getRouteStatus(landed).landing]);
  const undone = undoPlayerAction(valueOf(commitBareProcedure(landed, set)));
  expect(archivedViews(valueOf(getRouteArchive(undone)))).toEqual([before, undefined]);
  expect(archivedViews(source)).toEqual([before]);
});

it('preserves the other viewer and an unlanded sibling when forking a previously shared tip', () => {
  const saved = valueOf(getRouteArchive(valueOf(recordLanding(summoned))));
  const baseline = saved.branches[0];
  const opponent: Branch = { ...baseline, id: 'branch:opponent', landingViewer: 'opponent', fork: point,
    notes: { unresolved: [], interruptionDetails: [], stopReason: 'opponent only' } };
  const empty: Branch = { ...baseline, id: 'branch:empty', fork: point };
  const played = valueOf(replayBranch(readSaved(saved), baseline, catalog));
  const record = saved.nodes[0];
  const { historical } = record;
  const shared: RouteArchive = { ...saved, branches: [baseline, opponent, empty],
    index: { ...saved.index, branches: [baseline, opponent, empty].map(({ id, revision }) => ({ id, revision })) },
    nodes: [{ ...record, historical: { ...historical,
      alternateLanding: projectLanding(played, baseline, catalog, 'opponent'),
      landingBranches: [baseline, opponent].map(({ id, revision }) => ({ id, revision })) } }] };
  const original = archivedViews(shared);
  expect(original[1]?.viewer).toBe('opponent');
  expect(original[2]).toBeUndefined();
  const fork = valueOf(startWindowFork(shared, opponent, child, point, catalog, db.getCard));
  expect.soft(archivedViews(valueOf(getRouteArchive(fork)))).toEqual([...original, undefined]);
  const landed = valueOf(recordLanding(fork));
  const ownLanding = getRouteStatus(landed).landing!;
  expect(ownLanding.viewer).toBe('opponent');
  expect.soft(archivedViews(valueOf(getRouteArchive(landed)))).toEqual([...original, ownLanding]);
  const extended = valueOf(commitBareProcedure(landed, set));
  expect.soft(archivedViews(valueOf(getRouteArchive(extended)))).toEqual([...original, undefined]);
  expect(archivedViews(valueOf(getRouteArchive(undoPlayerAction(extended))))).toEqual([...original, undefined]);
});

it('preserves explicit baseline notes through fork creation, landing and undo', () => {
  const saved = valueOf(getRouteArchive(valueOf(recordLanding(summoned))));
  const notes = { stopReason: 'explicit stop', unresolved: ['explicit condition'],
    interruptionDetails: ['explicit interruption'] };
  const baseline = { ...saved.branches[0], notes };
  const source = { ...saved, branches: [baseline] };
  const before = valueOf(replayBranch(readSaved(source), baseline, catalog));
  const expected = projectLanding(before, baseline, catalog);
  expect(before.branch.notes).toEqual(notes);
  expect(expected).toMatchObject(notes);
  expect(archivedViews(source)[0]).toEqual(saved.nodes[0].historical.landing);
  expect(archivedViews(source)[0]?.stopReason).toBeUndefined();

  const fork = valueOf(startWindowFork(source, baseline, child, point, catalog, db.getCard));
  const landed = valueOf(recordLanding(fork));
  const undone = undoPlayerAction(valueOf(commitBareProcedure(landed, set)));
  for (const session of [fork, landed, undone]) {
    const archive = valueOf(getRouteArchive(session));
    const replayed = valueOf(replayBranch(readSaved(archive), baseline, catalog));
    expect.soft(archive.branches[0].notes).toEqual(notes);
    expect.soft(replayed).toEqual(before);
    expect.soft(archivedViews(archive)).toEqual([expected, getRouteStatus(session).landing]);
  }
});

it('adds a missing opponent projection only for the revision that records it', () => {
  const source = valueOf(getRouteArchive(valueOf(recordLanding(summoned))));
  const baseline = source.branches[0];
  const sibling: Branch = { ...baseline, ...child, fork: point, landingViewer: 'opponent' };
  const original: RouteArchive = { ...source, branches: [baseline, sibling],
    index: { ...source.index, branches: [...source.index.branches, child] },
    nodes: source.nodes.map(record => ({ ...record, historical: { ...record.historical,
      landingBranches: [{ id: baseline.id, revision: baseline.revision }] } })) };
  const revision = { ...child, revision: '2' };
  const fork = valueOf(startWindowFork(original, sibling, revision, point, catalog, db.getCard));
  const landed = valueOf(recordLanding(fork));
  const archive = valueOf(getRouteArchive(landed));
  expect(archive.nodes[0].historical.alternateLanding?.viewer).toBe('opponent');
  expect(archivedViews(archive)).toEqual([...archivedViews(original), getRouteStatus(landed).landing]);
});
