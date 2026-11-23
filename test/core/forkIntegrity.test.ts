import { expect, it } from 'vitest';
import {
  createInitialState, createRouteArchive, forkBranch, readArchive, replayBranch,
  type Branch, type NodeId, type ReplayedBranch,
} from '../../src/core';
import { advance, alternative, catalog, enterRoute, passWindow, readSaved, saveNode,
  valueOf, writeArchive } from './helpers/branchRoute';
import { clause, step } from './helpers/historyNodes';

function choiceBranches(firstMove = false) {
  const { entries, route } = enterRoute();
  const opening = entries.openings[0];
  let prefix: ReplayedBranch = { state: createInitialState(opening), path: [],
    branch: { ...route.branch, criticalWindows: [] } };
  if (!firstMove) {
    const starter = step(prefix.state, 'node:start', { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: 'window:start' } });
    prefix = passWindow(advance(prefix, starter));
  }
  function choose(id: NodeId, optionKey: string, drawn = 0) {
    return step(prefix.state, id, { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: `window:${id}` } }, { clauses: [
      clause('draw', 'procedure', { kind: 'draw', player: 'self',
        results: [{ kind: 'sampled', instanceId: opening.remaining.main[drawn].instanceId }] }),
      { ...clause('select', 'procedure'), choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] },
    ] });
  }
  const original = advance(prefix, choose('node:first', 'first'));
  const start = writeArchive(original.branch, { ...entries, nodes: original.path.map(saveNode) });
  const point = { kind: 'choice', nodeId: original.branch.tip, choiceKey: 'mode', clauseKey: 'select' } as const;
  const changed = valueOf(forkBranch(readSaved(start), original.branch, alternative,
    { ...point, alternative: choose('node:second', 'second') }, catalog));
  const records = { ...entries, nodes: [...original.path, ...changed.path].map(saveNode) };
  const saved = writeArchive(original.branch, records, [changed.branch]);
  return { prefix, original, choose, changed, records, saved, opening };
}

it('checks the same sampled draw at the replacement and at a descendant window fork', () => {
  const { original, changed, choose, records, saved, opening } = choiceBranches();
  const window = { kind: 'window', nodeId: changed.branch.tip, windowId: changed.state.window!.id } as const;
  const third = passWindow(valueOf(forkBranch(readSaved(saved), changed.branch,
    { id: 'branch:third', revision: '1' }, window, catalog)));
  const archive = writeArchive(original.branch, { ...records,
    nodes: [...records.nodes, ...third.path.map(saveNode)] }, [changed.branch, third.branch]);
  const read = readSaved(archive);
  for (const branch of archive.branches) expect(replayBranch(read, branch, catalog).ok).toBe(true);
  const nodes = archive.nodes.map(record => record.executable.id !== changed.branch.tip ? record : {
    ...record, executable: { ...record.executable, clauses: [clause('draw', 'procedure', {
      kind: 'draw', player: 'self', results: [{ kind: 'sampled', instanceId: opening.remaining.main[1].instanceId }],
    }), ...record.executable.clauses.slice(1)] },
  });
  const damaged = readSaved({ ...archive, nodes });
  expect(replayBranch(damaged, original.branch, catalog).ok).toBe(true);
  const rejected = [changed, third].map(({ branch }) => replayBranch(damaged, branch, catalog));
  for (const result of rejected) expect(result).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', nodeId: changed.branch.tip } });
  expect(rejected[1]).toEqual(rejected[0]);
  expect(forkBranch(damaged, third.branch, { id: 'branch:fourth', revision: '1' }, window, catalog).ok).toBe(false);
  expect(forkBranch(damaged, changed.branch, { id: 'branch:fourth', revision: '1' },
    { kind: 'choice', nodeId: changed.branch.tip, choiceKey: 'mode',
      alternative: choose('node:fourth', 'fourth', 1) }, catalog)).toMatchObject(rejected[0]);
  const legacyNodes = nodes.map(({ historical, executable: { choiceOrigin, ...executable } }) => ({ historical, executable }));
  const legacy = readSaved({ ...archive, nodes: legacyNodes });
  expect(replayBranch(legacy, third.branch, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', nodeId: changed.branch.tip } });
  const compact = writeArchive(original.branch, { ...records, nodes }, [third.branch]);
  expect(replayBranch(readSaved(compact), third.branch, catalog)).toMatchObject(rejected[0]);
  const oldRecords = archive.nodes.map(({ historical, executable: { choiceOrigin, ...executable } }) => ({ historical, executable }));
  const old = readSaved({ ...archive, nodes: oldRecords });
  const migrated = valueOf(replayBranch(old, third.branch, catalog));
  const roundTrip = writeArchive(original.branch, { ...records,
    nodes: [...original.path, ...migrated.path].map(saveNode) }, [migrated.branch]);
  expect(roundTrip.nodes.find(node => node.executable.id === changed.branch.tip)?.executable.choiceOrigin)
    .toEqual({ nodeId: original.branch.tip, choiceKey: 'mode', clauseKey: 'select' });
  expect(valueOf(replayBranch(readSaved(roundTrip), third.branch, catalog)).state).toEqual(third.state);
});

it('binds both roots of a first-move choice to the same opening during writing and replay', () => {
  const { original, changed, choose, records, opening } = choiceBranches(true);
  const other = { ...opening, id: 'other', hand: opening.hand.map(entry => ({ ...entry, use: 'available' as const })) };
  const otherNode = choose('node:other-root', 'first');
  const otherBranch: Branch = { ...original.branch, id: 'branch:other', openingId: other.id, tip: otherNode.id };
  const entries = { ...records, openings: [opening, other], nodes: [...records.nodes, saveNode(otherNode)] };
  const wrong = { ...changed.branch, openingId: other.id };
  expect(createRouteArchive(original.branch, entries, [wrong, otherBranch])).toMatchObject({
    ok: false, diagnostic: { code: 'root-opening-mismatch' } });
  expect(createRouteArchive(wrong, entries, [otherBranch, original.branch])).toMatchObject({
    ok: false, diagnostic: { code: 'root-opening-mismatch' } });
  const saved = writeArchive(original.branch, entries, [changed.branch, otherBranch]);
  const read = readSaved(saved);
  expect(valueOf(replayBranch(read, changed.branch, catalog)).state.reserved).toHaveLength(3);
  expect(valueOf(replayBranch(read, otherBranch, catalog)).state.reserved).toHaveLength(0);
  const forged = { ...changed.branch, fork: { ...changed.branch.fork!, nodeId: otherNode.id } };
  const forgedNodes = saved.nodes.map(record => record.executable.id !== forged.tip ? record : {
    ...record, executable: { ...record.executable, choiceOrigin: { ...record.executable.choiceOrigin!, nodeId: otherNode.id } },
  });
  for (const nodes of [saved.nodes, forgedNodes]) {
    const altered = readSaved({ ...saved, nodes, branches: [original.branch, forged, otherBranch] });
    expect(replayBranch(altered, forged, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'root-opening-mismatch' } });
    for (const branch of [original.branch, otherBranch]) expect(replayBranch(altered, branch, catalog).ok).toBe(true);
  }
});

it('isolates missing original ancestry and rejects a choice binding between two intact different parents', () => {
  const { original, changed, records, saved, prefix } = choiceBranches();
  const originalTip = original.path.at(-1)!;
  const parent = { ...prefix.path.at(-1)!, id: 'node:other-pass' as const };
  const independent = { ...original.branch, id: 'branch:parent' as const, tip: parent.id };
  const complete = writeArchive(original.branch, { ...records, nodes: [...records.nodes, saveNode(parent)] },
    [changed.branch, independent]);
  for (const parentId of ['node:missing', parent.id] as const) {
    const nodes = complete.nodes.map(record => record.executable.id !== originalTip.id ? record
      : { ...record, executable: { ...record.executable, parentId } });
    const read = valueOf(readArchive({ ...complete, nodes }));
    const source = replayBranch(read, original.branch, catalog);
    const replacement = replayBranch(read, changed.branch, catalog);
    if (parentId === 'node:missing') {
      expect(source).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', detail: parentId } });
      expect(replacement).toEqual(replayBranch(readSaved(saved), changed.branch, catalog));
    } else {
      expect(source.ok).toBe(true);
      expect(replacement).toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
    }
  }
  const damagedAncestry = complete.nodes.map(record => {
    if (record.executable.id === parent.id) return { ...record, executable: { ...parent, parentId: 'node:missing' } };
    if (record.executable.id === originalTip.id) return { ...record, executable: { ...originalTip, parentId: parent.id } };
    return record;
  });
  const read = valueOf(readArchive({ ...complete, nodes: damagedAncestry }));
  expect(replayBranch(read, original.branch, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  expect(replayBranch(read, changed.branch, catalog).ok).toBe(true);
});

it('rejects duplicate branch revisions, opening IDs and deck revisions before writing', () => {
  const { entries, route } = enterRoute();
  for (const [records, branches, path] of [
    [entries, [route.branch], ['index', 'branches', 1, 'revision']],
    [{ ...entries, openings: [...entries.openings, ...entries.openings] }, [], ['index', 'openingIds', 1]],
    [{ ...entries, decks: [...entries.decks, ...entries.decks] }, [], ['index', 'decks', 1, 'revision']],
  ] as const) {
    expect(createRouteArchive(route.branch, records, branches)).toMatchObject({
      ok: false, diagnostic: { code: 'duplicate-id', path } });
  }
});

it('checks the exact deck revision of every opening including an unused opening', () => {
  const { entries, route } = enterRoute();
  const opening = entries.openings[0];
  const extra = { ...opening, id: 'other', deck: { ...opening.deck, revision: 'absent' } };
  const records = { ...entries, openings: [opening, extra] };
  expect(createRouteArchive(route.branch, records)).toMatchObject({ ok: false,
    diagnostic: { code: 'missing-entry', path: ['openings', 1, 'deck'] } });
  const decks = [...entries.decks, { ...entries.decks[0], revision: extra.deck.revision }];
  const next = { ...route.branch, revision: 'next', openingId: extra.id, criticalWindows: [], tip: 'node:new' as const };
  const previous = entries.nodes[0].executable;
  const node = step(createInitialState(extra), next.tip, { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:new' } });
  const archive = writeArchive(route.branch, { ...records, decks, nodes: [saveNode(previous), saveNode(node)] }, [next]);
  const read = readSaved(archive);
  expect(read.index.decks).toHaveLength(2);
  for (const branch of archive.branches) expect(replayBranch(read, branch, catalog).ok).toBe(true);
});
