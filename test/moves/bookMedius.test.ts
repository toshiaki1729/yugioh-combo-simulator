import { beforeAll, expect, it } from 'vitest';
import { createRouteArchive, getArchivedLanding, matchesRecord, replayBranch } from '../../src/core';
import { addBookRevision, BASELINE_BRANCH_ID, getBookArchive, getBookRevision, openBookBranch, recordBookLanding,
  rejudgeBookRevision, startBookFork, viewBookRevision, type RouteBook } from '../../src/moves';
import { valueOf, readSaved } from '../core/helpers/branchRoute';
import { fixtureCatalog, lookup, makeMediusBook } from './bookMedius';

let setup: ReturnType<typeof makeMediusBook>;
beforeAll(() => { setup = makeMediusBook(); });

function inspectLandings(book: RouteBook) {
  const archive = valueOf(getBookArchive(book));
  const read = readSaved(archive);
  for (const branch of archive.branches) {
    const historical = valueOf(viewBookRevision(book, branch));
    const opened = valueOf(openBookBranch(book, branch.id, fixtureCatalog, lookup));
    const replay = valueOf(replayBranch(read, branch, fixtureCatalog));
    expect(opened.session.state).toEqual(replay.state);
    expect(opened.session.actions.map(row => row.nodeIds)).toEqual(valueOf(getBookRevision(book, branch)).actions);
    expect(historical.landing).toEqual(opened.session.nodes.at(-1)!.historical.landing);
    expect(historical.landing).toEqual(getArchivedLanding(archive.nodes.find(row => row.executable.id === branch.tip)!.historical, branch));
    expect(historical.landing).toBeDefined();
    expect(valueOf(recordBookLanding(opened)).session.nodes.at(-1)!.historical.landing).toEqual(historical.landing);
  }
}

it('round-trips four Medius branches and rebuilds the same core archive landings', () => {
  const { book } = setup;
  const json = JSON.stringify(book);
  const restored: RouteBook = JSON.parse(json);
  expect(restored).toStrictEqual(book);
  expect(Object.keys(restored.nodes)).toHaveLength(71);
  const archive = valueOf(getBookArchive(restored));
  const [baseline, ...alternatives] = archive.branches;
  const rebuilt = valueOf(createRouteArchive(baseline, archive, alternatives));
  expect(readSaved(rebuilt).diagnostics).toEqual([]);
  expect(matchesRecord(rebuilt.nodes, archive.nodes)).toBe(true);
  expect(rebuilt.branches).toEqual(archive.branches);
  inspectLandings(restored);
  const samples = Array.from({ length: 11 }, () => {
    const start = performance.now();
    const result = openBookBranch(restored, BASELINE_BRANCH_ID, fixtureCatalog, lookup);
    const elapsed = performance.now() - start;
    expect(valueOf(result).session.nodes).toHaveLength(54);
    return elapsed;
  });
  console.info('Medius JSON UTF-8 bytes:', Buffer.byteLength(json), 'baseline open median ms (11 runs):',
    samples.sort((a, b) => a - b)[5].toFixed(3));
});

it('rebuilds the indexed Medius baseline first after superseding its revision', () => {
  const revised = valueOf(addBookRevision(setup.book, BASELINE_BRANCH_ID));
  const archive = valueOf(getBookArchive(revised));
  const [baseline, ...alternatives] = archive.branches;
  expect(archive.index.baseline.revision).toBe(revised.heads[BASELINE_BRANCH_ID]);
  const rebuilt = valueOf(createRouteArchive(baseline, archive, alternatives));
  expect(rebuilt.index.baseline).toEqual(archive.index.baseline);
  expect(rebuilt.index.branches).toEqual(archive.index.branches);
  expect(readSaved(rebuilt).diagnostics).toEqual([]);
});

it('keeps a second response at one window and a nested fork without changing the baseline records', () => {
  const { book, baselineEditor, children, secondAsh, point } = setup;
  const second = secondAsh(book);
  expect(second.ref.id).not.toBe(children[0].id);
  const ogre = valueOf(openBookBranch(second.book, children[2].id, fixtureCatalog, lookup));
  const last = ogre.session.nodes.at(-1)!.executable;
  if (!('opens' in last.lifecycle)) throw Error('Missing fork window');
  const nested = valueOf(recordBookLanding(valueOf(startBookFork(ogre.book, ogre.ref.id,
    { kind: 'window', nodeId: last.id, windowId: last.lifecycle.opens.id }, fixtureCatalog, lookup))));
  expect(valueOf(getBookRevision(nested.book, nested.ref)).parent).toEqual(ogre.ref);
  for (const ref of [...children, second.ref]) {
    expect(valueOf(getBookRevision(nested.book, ref))).toMatchObject({ parent: baselineEditor.ref, branch: { fork: point } });
  }
  expect(Object.keys(nested.book.heads)).toHaveLength(6);
  const reopened = valueOf(openBookBranch(nested.book, BASELINE_BRANCH_ID, fixtureCatalog, lookup));
  expect(matchesRecord(reopened.session.nodes, baselineEditor.session.nodes)).toBe(true);
  inspectLandings(nested.book);
});

it.each(['decode', 'replay'])('isolates an Ash tip %s failure from history, other landings and forks', damage => {
  const { children, point } = setup;
  const book: RouteBook = structuredClone(setup.book);
  const ash = children[0];
  const before = valueOf(viewBookRevision(book, ash));
  const tip = before.branch.tip!;
  Object.assign(book.nodes[tip].executable, { lifecycle: damage === 'decode'
    ? { kind: 'broken' } : { kind: 'resolve', chainId: 'chain:missing', linkId: 'link:missing' } });
  const damaged = JSON.stringify(book.nodes[tip]);
  expect(valueOf(viewBookRevision(book, ash))).toEqual(before);
  expect(openBookBranch(book, ash.id, fixtureCatalog, lookup)).toMatchObject({ ok: false, diagnostic: { code: expect.any(String) } });
  const judged = rejudgeBookRevision(book, ash, fixtureCatalog);
  if (damage === 'decode') expect(judged.ok).toBe(false);
  else expect(valueOf(judged).blockedAt?.nodeId).toBe(tip);
  const sibling = valueOf(openBookBranch(book, children[1].id, fixtureCatalog, lookup));
  const continued = valueOf(recordBookLanding(sibling));
  const fork = valueOf(startBookFork(continued.book, BASELINE_BRANCH_ID, point, fixtureCatalog, lookup));
  expect(fork.session.state.window?.id).toBe(point.windowId);
  const fresh = setup.secondAsh(continued.book);
  expect(valueOf(viewBookRevision(fresh.book, fresh.ref)).landing).toBeDefined();
  expect(rejudgeBookRevision(fresh.book, children[1], fixtureCatalog).ok).toBe(true);
  expect(JSON.stringify(fresh.book.nodes[tip])).toBe(damaged);
  expect(valueOf(viewBookRevision(fresh.book, ash)).landing).toEqual(before.landing);
});

it('isolates a damaged historical tip from a healthy sibling and preserves the original record', () => {
  const book: RouteBook = structuredClone(setup.book);
  const [ash, sibling] = setup.children;
  const tip = valueOf(getBookRevision(book, ash)).branch.tip!;
  Object.assign(book.nodes[tip].historical, { labels: null });
  const original = JSON.stringify(book.nodes[tip]);
  expect(viewBookRevision(book, ash)).toMatchObject({ ok: false, diagnostic: { code: 'invalid-array' } });
  const healthy = valueOf(recordBookLanding(valueOf(openBookBranch(book, sibling.id, fixtureCatalog, lookup))));
  expect(valueOf(viewBookRevision(healthy.book, sibling)).landing).toBeDefined();
  expect(JSON.stringify(healthy.book.nodes[tip])).toBe(original);
});
