import { expect, it } from 'vitest';
import {
  createRouteArchive, forkBranch, readArchive, replayBranch,
  type ExecutableNode, type HistoryNode, type NodeId,
} from '../../src/core';
import { advance, alternative, catalog, enterRoute, passWindow, readSaved, resolveDraw,
  saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { chainId, clause, step } from './helpers/historyNodes';

it('binds a choice fork to the target and preserves the preceding sampled draw and earlier choices', () => {
  const { route, entries } = enterRoute();
  const passed = passWindow(route);
  const cards = entries.openings[0].remaining.main;
  const origin = { zone: 'deck', player: 'self' } as const;
  function choose(id: NodeId, drawn: number, target: number, option = 'add'): ExecutableNode {
    const selected = cards[target].instanceId;
    const draw = clause('draw', 'resolution', { kind: 'draw', player: 'self',
      results: [{ kind: 'sampled', instanceId: cards[drawn].instanceId }] });
    const search = clause('search', 'resolution', { kind: 'move', reason: 'addToHand', cause: 'effect',
      card: { instanceId: selected, location: origin }, to: { zone: 'hand', player: 'self' } });
    return step(passed.state, id, { kind: 'resolve', chainId, linkId: 'link:draw' }, {
      clauses: [draw, { ...search, choices: [{ kind: 'option', choiceKey: 'mode', optionKey: option },
        { kind: 'cards', choiceKey: 'target', cards: [selected] }] }],
    });
  }
  const original = advance(passed, choose('node:original', 0, 1));
  const archive = writeArchive(original.branch, { ...entries, nodes: original.path.map(saveNode) });
  const read = readSaved(archive);
  const point = { kind: 'choice', nodeId: original.branch.tip, clauseKey: 'search', choiceKey: 'target' } as const;
  const replacement = choose('node:replacement', 0, 2);
  const fork = valueOf(forkBranch(read, original.branch, alternative, { ...point, alternative: replacement }, catalog));
  expect(fork.state.cards.find(card => card.instanceId === cards[0].instanceId)?.location.zone).toBe('hand');
  expect(fork.state.cards.find(card => card.instanceId === cards[2].instanceId)?.location.zone).toBe('hand');
  const different = { ...original.path.at(-1)!, id: 'node:no-choice' as const, clauses: [] };
  const saved = writeArchive(original.branch, { ...entries,
    nodes: [...original.path, ...fork.path, different].map(saveNode) }, [fork.branch]);
  for (const invalid of [choose('node:replacement', 1, 2), choose('node:replacement', 0, 2, 'other')]) {
    expect(forkBranch(read, original.branch, alternative, { ...point, alternative: invalid }, catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
    const nodes = saved.nodes.map(node => node.executable.id === invalid.id ? saveNode(invalid) : node);
    expect(replayBranch(readSaved({ ...saved, nodes }), fork.branch, catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'fork-point-invalid' } });
  }
  for (const nodeId of [passed.branch.tip, different.id, replacement.id]) {
    const fabricated = { ...fork.branch, fork: { ...point, nodeId, alternativeNodeId: replacement.id } };
    const altered = readSaved({ ...saved, branches: [original.branch, fabricated] });
    expect(replayBranch(altered, fabricated, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
    expect(replayBranch(altered, original.branch, catalog).ok).toBe(true);
  }
  const corrupted = saved.nodes.map(node => node.executable.id === original.branch.tip
    ? { ...node, executable: { ...node.executable, phase: null } } : node);
  expect(replayBranch(valueOf(readArchive({ ...saved, nodes: corrupted })), fork.branch, catalog).ok).toBe(true);
});

it('coalesces reordered shared records and rejects conflicting records and missing baseline tips', () => {
  const { route, entries } = enterRoute();
  const original = entries.nodes[0];
  const reordered = { historical: original.historical, executable:
    Object.fromEntries(Object.entries(original.executable).reverse()) } as HistoryNode;
  expect(writeArchive(route.branch, { ...entries, nodes: [original, reordered] }).nodes).toHaveLength(1);
  for (const conflict of [{ ...original, historical: { ...original.historical, summary: 'different' } },
    { ...original, executable: { ...original.executable, actor: 'opponent' as const } }]) {
    expect(createRouteArchive(route.branch, { ...entries, nodes: [original, conflict] })).toMatchObject({
      ok: false, diagnostic: { code: 'shared-node-conflict', nodeId: route.branch.tip, path: ['nodes', 1] } });
  }
  expect(createRouteArchive({ ...route.branch, tip: 'node:missing' }, entries)).toMatchObject({
    ok: false, diagnostic: { code: 'missing-entry', path: ['branches', 0, 'tip'] } });
});

it('pins a shared root to one opening even when a sibling selects different reserved cards', () => {
  const { route, entries, window, archive } = enterRoute();
  const opening = entries.openings[0];
  const other = { ...opening, id: 'other', hand: opening.hand.map(entry => ({ ...entry, use: 'reserved' as const })) };
  const records = { ...entries, openings: [opening, other] };
  const fork = valueOf(forkBranch(readSaved(archive), route.branch, alternative, window, catalog));
  const saved = writeArchive(route.branch, records, [fork.branch]);
  const changed = { ...fork.branch, openingId: other.id };
  const read = readSaved({ ...saved, branches: [changed, route.branch] });
  expect(replayBranch(read, route.branch, catalog).ok).toBe(true);
  expect(replayBranch(read, changed, catalog)).toMatchObject({ ok: false, diagnostic: {
    code: 'root-opening-mismatch', path: ['branches', 0, 'openingId'] } });
  expect(createRouteArchive(route.branch, records, [changed])).toMatchObject({
    ok: false, diagnostic: { code: 'root-opening-mismatch' } });
  const { rootOpenings, ...legacyIndex } = saved.index;
  expect(rootOpenings).toEqual([{ nodeId: window.nodeId, openingId: opening.id }]);
  expect(replayBranch(readSaved({ ...saved, index: legacyIndex }), route.branch, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'root-opening-unknown' } });
  const oneOpening = { ...archive, index: { ...archive.index, rootOpenings: undefined } };
  expect(valueOf(replayBranch(readSaved(oneOpening), route.branch, catalog)).state).toEqual(route.state);
});

it('forks through readable ancestry of a malformed leaf and reports an unreadable parent', () => {
  const { route, entries, window } = enterRoute();
  const baseline = resolveDraw(route);
  const saved = writeArchive(baseline.branch, { ...entries, nodes: baseline.path.map(saveNode) });
  for (const hasParent of [true, false]) {
    const nodes = saved.nodes.map(node => node.executable.id !== baseline.branch.tip ? node : {
      executable: { ...node.executable, phase: null, parentId: hasParent ? node.executable.parentId : false },
      historical: null,
    });
    const read = valueOf(readArchive({ ...saved, nodes }));
    expect(replayBranch(read, baseline.branch, catalog).ok).toBe(false);
    const fork = forkBranch(read, baseline.branch, alternative, window, catalog);
    if (hasParent) expect(valueOf(fork).state).toStrictEqual(route.state);
    else expect(fork).toMatchObject({ ok: false, diagnostic: {
      code: 'fork-ancestry-unknown', nodeId: baseline.branch.tip } });
  }
});
