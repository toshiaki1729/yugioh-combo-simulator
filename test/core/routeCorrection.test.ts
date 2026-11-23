import { expect, it } from 'vitest';
import { applyNode, compareLandings, correctSharedStep, forkBranch, projectLanding, rejudgeBranch, replayBranch,
  type Branch, type ExecutableNode, type ReplayedBranch } from '../../src/core';
import { readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { clause } from './helpers/historyNodes';
import { playGrantTip, prepareGrant, ruleStep } from './helpers/manualGrant';
import { graveyard, move } from './helpers/reducerBoards';

function grantRoute() {
  const scene = prepareGrant();
  const { board, branch, catalog, entries, node, setup } = scene;
  const commit = applyNode(board, node, catalog, 'commit');
  if (!commit.ok) throw new Error(commit.diagnostic.reason);
  const tip = playGrantTip(commit.value, node, catalog, 'hand');
  const baseline = { ...branch, tip: tip.tip };
  const nodes = [...entries.nodes, saveNode(commit.executable), ...tip.nodes];
  const first = readSaved(writeArchive(baseline, { ...entries, nodes }));
  function passAt(id: Branch['id'], source: ExecutableNode) {
    if (!('opens' in source.lifecycle)) throw new Error(source.id);
    const fork = valueOf(forkBranch(first, baseline, { id, revision: '1' }, { kind: 'window',
      nodeId: source.id, windowId: source.lifecycle.opens.id }, catalog));
    const pass = ruleStep(fork.state, `node:pass-${id}`, { kind: 'pass', window: fork.state.window! },
      { actor: 'opponent' });
    valueOf(applyNode(fork.state, pass, catalog));
    nodes.push(saveNode(pass));
    return { ...fork.branch, tip: pass.id };
  }
  const shared = passAt('branch:shared', setup);
  const early = passAt('branch:early', nodes[0].executable);
  const archive = writeArchive(baseline, { ...entries, nodes }, [shared, early]);
  return { ...scene, baseline, archive, shared, early, tip };
}

it('corrects a shared step, reports only the dependent failure, and reopens the old revision and unrelated sibling', () => {
  const { archive, catalog, baseline, shared, early, setup, node, tip } = grantRoute();
  const before = JSON.stringify(archive);
  const previous = readSaved(archive);
  const oldResults = archive.branches.map(branch => valueOf(replayBranch(previous, branch, catalog)));
  const changed = valueOf(correctSharedStep(archive, { kind: 'replace', node: { ...setup, clauses: [] } }, '2', catalog));
  expect(JSON.stringify(archive)).toBe(before);
  expect(changed.branches.map(({ branch }) => [branch.id, branch.previousRevision, branch.revision]))
    .toEqual([[baseline.id, '1', '2'], [shared.id, '1', '2']]);
  const failures = changed.steps.filter(step => step.status === 'failed');
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatchObject({ previousNodeId: node.id, diagnostic: { code: 'instance-not-in-origin',
    nodeId: failures[0].nodeId, reason: expect.stringMatching(/[ぁ-ん]/u) } });
  const waiting = changed.steps.filter(step => step.status === 'awaiting-recheck');
  expect(waiting.map(step => step.previousNodeId)).toEqual(tip.nodes.map(n => n.executable.id));
  expect(waiting.every(step => step.blockedBy === failures[0].nodeId)).toBe(true);
  expect(changed.steps.filter(step => step.status === 'replayed').map(step => step.previousNodeId))
    .toEqual([setup.id, shared.tip]);
  const reopened = readSaved(changed.archive);
  const repeated = valueOf(rejudgeBranch(reopened, changed.archive.index.baseline, catalog));
  expect(repeated.blockedAt).toEqual(failures[0].diagnostic);
  expect(repeated.changed.map(step => step.nodeId)).not.toContain(failures[0].nodeId);
  expect(valueOf(reopened.nodes.find(row => row.historical.ok && row.historical.value.nodeId === failures[0].nodeId)!.historical)
    .operationsApplied).toBe(false);
  for (const old of oldResults) expect(valueOf(replayBranch(reopened, old.branch, catalog))).toEqual(old);
  expect(changed.archive.branches.filter(branch => branch.id === early.id)).toEqual([early]);
  for (const { branch, replay } of changed.branches) {
    expect(replayBranch(reopened, branch, catalog)).toEqual(replay);
    expect(replay.ok).toBe(branch.id === shared.id);
  }
  const tipView = changed.archive.nodes.find(n => n.executable.id === changed.branches[0].branch.tip)!.historical;
  expect(tipView.judgment.finding).toMatchObject({ code: 'awaiting-recheck', detail: failures[0].nodeId });
  expect(tipView.landing).toBeUndefined();
  expect(changed.archive.index.baseline).toMatchObject({ id: baseline.id, revision: '2' });
});

it('inserts a forgotten pass and replays the revised suffix including its manual commitment and restriction', () => {
  const { archive, catalog, baseline, entries, setup, node } = grantRoute();
  const [normal, pass] = entries.nodes.map(record => record.executable);
  const mistake = { ...setup, parentId: normal.id };
  const nodes = archive.nodes.filter(record => record.executable.id !== pass.id).map(record =>
    record.executable.id === setup.id ? saveNode(mistake) : record);
  const saved = writeArchive(baseline, { ...entries, nodes }, archive.branches.slice(1));
  expect(replayBranch(readSaved(saved), baseline, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
  const fixed = valueOf(correctSharedStep(saved, { kind: 'insertBefore', target: setup.id, node: pass }, '2', catalog));
  const read = readSaved(fixed.archive);
  expect(fixed.steps.every(step => step.status === 'replayed')).toBe(true);
  expect(fixed.steps[0]).toMatchObject({ nodeId: pass.id, previousNodeId: null });
  const revised = valueOf(replayBranch(read, fixed.branches[0].branch, catalog));
  expect(revised.path.slice(0, 2).map(step => step.id)).toEqual([normal.id, pass.id]);
  const manualId = fixed.steps.find(step => step.previousNodeId === node.id)!.nodeId;
  expect(revised.state.manualNodeIds).toEqual([manualId]);
  expect(revised.state.restrictions[0].startsAt).toBe(manualId);
  expect(projectLanding(revised, fixed.archive.index.baseline, catalog).manualNodeIds).toEqual([manualId]);
  expect(replayBranch(read, baseline, catalog)).toMatchObject({ ok: false, diagnostic: { nodeId: setup.id } });
  const again = valueOf(correctSharedStep(fixed.archive, { kind: 'replace', node: normal }, '3', catalog));
  expect(again.branches.map(({ branch }) => branch.previousRevision).sort()).toEqual(['1', '2', '2']);
  expect(again.branches).toHaveLength(3);
  expect(again.branches.every(result => result.replay.ok)).toBe(true);
});

it('rejects an invalid edit, conflicting IDs and a retired target while keeping its archive readable', () => {
  const { archive, setup, catalog } = grantRoute();
  const replace = { kind: 'replace', node: setup } as const;
  const revised = valueOf(correctSharedStep(archive, replace, '2', catalog));
  const cases = [
    [archive, replace, '1', 'duplicate-id'],
    [archive, { kind: 'insertBefore', target: setup.id, node: setup }, '2', 'duplicate-id'],
    [archive, { ...replace, node: { ...setup, id: 'node:absent' } }, '2', 'missing-entry'],
    [archive, { ...replace, node: { ...setup, parentId: null } }, '2', 'edit-parent-mismatch'],
    [archive, { ...replace, node: { ...setup, phase: 'end' } }, '2', 'history-phase-invalid'],
    [revised.archive, replace, '3', 'edit-target-unused'],
  ] as const;
  for (const [saved, edit, revision, code] of cases) {
    const before = JSON.stringify(saved);
    expect(correctSharedStep(saved, edit, revision, catalog)).toMatchObject({ ok: false, diagnostic: { code } });
    expect(JSON.stringify(saved)).toBe(before);
  }
  const read = readSaved(revised.archive);
  for (const { branch, replay } of revised.branches) {
    expect(valueOf(replayBranch(read, branch, catalog))).toEqual(valueOf(replay));
  }
});

it.each(['saved viewer', 'older landing'])('keeps the opponent viewer across a failed revision and a subsequent repair using the %s', mode => {
  const { archive, catalog, baseline, setup } = grantRoute();
  const prior = valueOf(replayBranch(readSaved(archive), baseline, catalog));
  const landing = projectLanding(prior, baseline, catalog, 'opponent');
  const nodes = archive.nodes.map(record => record.executable.id !== baseline.tip ? record :
    { ...record, historical: { ...record.historical, landing } });
  const initial = writeArchive(baseline, { ...archive, nodes }, archive.branches.slice(1));
  const failed = valueOf(correctSharedStep(initial, { kind: 'replace', node: { ...setup, clauses: [] } }, 'failed', catalog));
  expect(failed.branches[0].replay.ok).toBe(false);
  const target = failed.steps.find(step => step.previousNodeId === setup.id)!.nodeId;
  const branch = failed.branches[0].branch;
  expect(branch.landingViewer).toBe('opponent');
  expect(failed.archive.nodes.find(record => record.executable.id === branch.tip)?.historical.landing).toBeUndefined();
  const { landingViewer, ...legacy } = branch;
  const others = failed.archive.branches.filter(entry => entry.id !== branch.id || entry.revision !== branch.revision);
  const saved = mode === 'saved viewer' ? writeArchive(branch, failed.archive) : writeArchive(legacy, failed.archive, others);
  const fixed = valueOf(correctSharedStep(JSON.parse(JSON.stringify(saved)),
    { kind: 'replace', node: { ...setup, id: target } }, 'repaired', catalog));
  const read = readSaved(fixed.archive);
  const restored = valueOf(replayBranch(read, fixed.branches[0].branch, catalog));
  const historical = valueOf(read.nodes.find(entry => entry.historical.ok && entry.historical.value.nodeId === restored.branch.tip)!.historical);
  expect(historical.landing?.viewer).toBe('opponent');
  expect(historical.landing?.cards).toEqual(landing.cards);
});

it('compares zones, material hosts, both hand uses, usages, restrictions, active negations, manual steps and unknowns from replay', () => {
  const { board, branch, entries, node, host, catalog, material } = prepareGrant();
  const hand = board.cards.filter(card => card.location.zone === 'hand').slice(0, 2);
  const opening = entries.openings[0];
  const reservedId = hand[1].instanceId;
  const openings = [{ ...opening, hand: opening.hand.map(slot => slot.card.instanceId === reservedId
    ? { ...slot, use: 'reserved' as const } : slot) }];
  const source = writeArchive(branch, { ...entries, openings });
  const start = valueOf(replayBranch(readSaved(source), branch, catalog));
  const applied = applyNode(start.state, node, catalog, 'commit');
  if (!applied.ok) throw new Error(applied.diagnostic.reason);
  const resolved = playGrantTip(applied.value, node, catalog, 'deck');
  const pass = ruleStep(resolved.state, 'node:pass-close', { kind: 'pass', window: resolved.state.window! }, { actor: 'opponent' });
  const ready = valueOf(applyNode(resolved.state, pass, catalog));
  const discard = ruleStep(ready, 'node:discard', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:discard' } },
    { clauses: [clause('outcome', 'procedure', ...hand.map(card => move(card, graveyard, 'discard', 'effect')),
      { kind: 'negateInstance', occurrence: host, duration: 'endOfTurn', resetsWhenFaceDown: true })] });
  valueOf(applyNode(ready, discard, catalog));
  const after = { ...branch, id: 'branch:activated' as const, tip: discard.id };
  const nodes = [...entries.nodes, saveNode(applied.executable), ...resolved.nodes, saveNode(pass), saveNode(discard)];
  const read = readSaved(writeArchive(branch, { ...entries, openings, nodes }, [after]));
  const land = (tip: ReplayedBranch['branch']) => projectLanding(valueOf(replayBranch(read, tip, catalog)), branch, catalog);
  const difference = valueOf(compareLandings(land(branch), land(after)));
  expect(difference.zones.map(change => change.zone).sort()).toEqual(['graveyard', 'hand', 'material', 'monster']);
  expect(difference.zones.find(change => change.zone === 'graveyard')?.added).toHaveLength(3);
  expect(difference.materials).toMatchObject({ removed: [{ instanceId: material.instanceId, location: { host } }], added: [] });
  expect(difference.hand.available.removed.map(card => card.instanceId)).toEqual([hand[0].instanceId]);
  expect(difference.hand.reserved.removed.map(card => card.instanceId)).toEqual([reservedId]);
  expect(difference.usages).toMatchObject({ added: [{ consumed: 1 }], removed: [] });
  expect(difference.restrictions).toMatchObject({ added: [{ id: 'lock' }], removed: [] });
  expect(difference.negatedEffects).toMatchObject({ added: [{ occurrence: host, duration: 'endOfTurn' }], removed: [] });
  expect(difference.manualNodeIds).toEqual({ added: [node.id], removed: [] });
  expect(difference.unresolved).toEqual({ added: node.processing.remainingUnknowns, removed: [] });
});
