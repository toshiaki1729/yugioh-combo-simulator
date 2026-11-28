import { expect, it } from 'vitest';
import {
  forkBranch, projectLanding, readArchive, replayBranch, routeMessages,
  type Branch, type ExecutableNode,
} from '../../src/core';
import { chainId, clause, response, step } from './helpers/historyNodes';
import {
  advance, alternative, answerEffect, catalog, enterRoute, finishChain, passWindow,
  readSaved, resolveDraw, saveNode, valueOf, writeArchive,
} from './helpers/branchRoute';
import { monster, summon } from './helpers/reducerBoards';

it('opens a synthetic deck, commits an activation, forks at its response window, resolves both tips and replays both landings from JSON', () => {
  const { route, entries, random, window } = enterRoute();
  const baseline = resolveDraw(route, [{ kind: 'introduce', cards: [],
    assumptions: ['baseline only'], evidenceIds: [] }]);
  baseline.branch = { ...baseline.branch, goal: { ...baseline.branch.goal!, result: 'reached' },
    notes: { interruptionDetails: ['除去か無効のどちらか1回'], unresolved: [] } };
  const finished = writeArchive(baseline.branch, { ...entries, nodes: baseline.path.map(saveNode) });
  const fork = valueOf(forkBranch(readSaved(finished), baseline.branch, alternative, window, catalog));
  expect(baseline.state.assumptions).toContain('baseline only');
  expect(fork.state.assumptions).toEqual([]);
  expect(fork.state.history?.map(entry => entry.nodeId)).toEqual([window.nodeId]);
  expect(fork.state.chain?.links.map(entry => entry.status)).toEqual(['pending']);
  expect(fork.state.cards.some(card => card.instanceId === 'instance:drawn')).toBe(false);
  expect(fork.path).toStrictEqual(route.path);
  expect(fork.state).toStrictEqual(route.state);
  const answer = response(fork.state, 'answer');
  const committed: ExecutableNode = { ...answer, versions: { ...answer.versions, definitions: [answerEffect] },
    lifecycle: { ...answer.lifecycle, link: { ...answer.lifecycle.link, effect: answerEffect } } };
  const passed = passWindow(advance(fork, committed));
  const negation = step(passed.state, 'node:negate',
    { kind: 'resolve', chainId, linkId: answer.lifecycle.link.id }, { actor: 'opponent',
      clauses: [clause('negate', 'resolution', { kind: 'negateEffect', linkId: 'link:draw' })] });
  const negated = advance(passed, { ...negation, versions: committed.versions,
    processing: { mode: 'manual', committedAt: negation.id, playerChoice: 'negate',
      remainingUnknowns: ['manual condition'], evidenceIds: ['example'], evidenceNote: 'test' } });
  const resolved = advance(negated, step(negated.state, 'node:skip-draw',
    { kind: 'resolve', chainId, linkId: 'link:draw' }, { clauses: [{ ...clause('draw', 'resolution'),
      status: 'skipped', code: 'link-effect-negated', reason: 'link-effect-negated' }] }));
  const stopped = finishChain(resolved);
  stopped.branch = { ...stopped.branch, goal: { ...stopped.branch.goal!, result: 'unreached' },
    memo: [{ document: 'memo.json', entry: '193', status: 'unexplored' }],
    notes: { interruptionDetails: [], unresolved: ['branch condition'],
      stopReason: routeMessages['stopped-unexplored'] } };

  const landings = [baseline, stopped].map(tip => projectLanding(tip, baseline.branch, catalog));
  const [normal, interrupted] = landings;
  expect(normal.manualNodeIds).toEqual([]);
  expect(normal.goal?.result).toBe('reached');
  expect(normal.interruptionDetails).toEqual(['除去か無効のどちらか1回']);
  expect(normal.cards.filter(card => card.use === 'reserved')).toHaveLength(3);
  expect(normal.cards.filter(card => card.use === 'available')).toHaveLength(3);
  const drawn = normal.cards.find(card => card.instanceId === 'instance:drawn');
  expect(drawn).toMatchObject({ displayName: '不明なカード', identity: { kind: 'unresolved',
    candidates: entries.openings[0].remaining.main.map(card => card.instanceId) } });
  expect(interrupted.cards).toHaveLength(6);
  expect(interrupted.cards.find(card => card.instanceId === 'instance:answer')).toMatchObject({
    location: { zone: 'graveyard', player: 'opponent' } });
  expect(interrupted.cards.some(card => card.instanceId === drawn?.instanceId)).toBe(false);
  expect(interrupted).toMatchObject({ goal: { result: 'unreached' }, manualNodeIds: [negation.id],
    unresolved: ['branch condition', 'manual condition'], stopReason: 'この手順は停止。他の応手は未確認',
    criticalWindows: [window.windowId], baseline: { id: baseline.branch.id,
      revision: baseline.branch.revision, tip: baseline.branch.tip } });

  const nodes = [...baseline.path, ...stopped.path].map(saveNode);
  for (const [index, tip] of [baseline, stopped].entries()) {
    nodes.find(node => node.executable.id === tip.branch.tip)!.historical.landing = landings[index];
  }
  const archiveText = JSON.stringify(writeArchive(baseline.branch, { ...entries, nodes }, [stopped.branch]));
  const reopened = valueOf(readArchive(JSON.parse(archiveText)));
  expect(reopened.diagnostics).toEqual([]);
  expect(reopened.openings).toHaveLength(1);
  expect(reopened.index.nodeIds.filter(id => id === window.nodeId)).toHaveLength(1);
  for (const [index, tip] of [baseline, stopped].entries()) {
    const replayed = valueOf(replayBranch(reopened, tip.branch, catalog));
    expect(projectLanding(replayed, reopened.index.baseline, catalog)).toStrictEqual(landings[index]);
    expect(valueOf(reopened.nodes.find(({ executable }) =>
      executable.ok && executable.value.id === tip.branch.tip)!.historical).landing).toStrictEqual(landings[index]);
    expect(replayed.branch.memo).toEqual(tip.branch.memo);
  }
  expect(reopened.index.nodeIds).not.toContain('node:193');
  expect(random).toHaveBeenCalledTimes(5);
});

it('forks a recorded choice after a draw, sharing the draw and replacing the first summon', () => {
  const { route, entries, random } = enterRoute();
  const shared = passWindow(resolveDraw(route));
  function choose(index: number) {
    const card = shared.state.cards[index];
    const opens = { kind: 'afterProcedure', id: `window:summon-${index}` } as const;
    return step(shared.state, `node:summon-${index}`, { kind: 'procedure', opens }, { clauses: [
      { ...clause('summon', 'procedure', summon(card, monster(card), 'normal')),
        choices: [{ choiceKey: 'monster', kind: 'cards', cards: [card.instanceId] }] },
    ] });
  }
  const original = advance(shared, choose(0));
  const newChoice = choose(1);
  const nodes = original.path.map(saveNode);
  const archive = writeArchive(original.branch, { ...entries, nodes });
  const changed = valueOf(forkBranch(readSaved(archive), original.branch, alternative,
    { kind: 'choice', nodeId: original.branch.tip, choiceKey: 'monster', alternative: newChoice }, catalog));
  expect(changed.path.slice(0, -1)).toEqual(shared.path);
  expect(changed.branch.fork).toStrictEqual({ kind: 'choice', nodeId: original.branch.tip,
    alternativeNodeId: newChoice.id, choiceKey: 'monster', clauseKey: 'summon' });
  expect(changed.branch.goal?.result).toBe('unassessed');
  const saved = readSaved(writeArchive(original.branch, { ...entries,
    nodes: [...nodes, saveNode(newChoice)].reverse() }, [changed.branch]));
  const expectedDraw = projectLanding(shared, saved.index.baseline, catalog).cards.find(card =>
    card.instanceId === 'instance:drawn');
  for (const [index, branch] of [original.branch, changed.branch].entries()) {
    const result = valueOf(replayBranch(saved, branch, catalog));
    const landing = projectLanding(result, saved.index.baseline, catalog);
    expect(landing.cards.find(card => card.location.zone === 'monster')?.instanceId)
      .toBe(entries.openings[0].hand[index].card.instanceId);
    expect(landing.cards.find(card => card.instanceId === 'instance:drawn')).toEqual(expectedDraw);
    expect(result.state.players.self.remainingDeckCount).toBe(2);
    expect(result.state.players.self.normalSummonsRemaining).toBe(0);
  }
  const damaged = nodes.map(record => record.executable.id === original.branch.tip
    ? { ...record, executable: { ...record.executable, actor: 'opponent' as const, phase: 'end' as const } }
    : record);
  const isolated = readSaved(writeArchive(original.branch, { ...entries,
    nodes: [...damaged, saveNode(newChoice)] }, [changed.branch]));
  expect(replayBranch(isolated, original.branch, catalog).ok).toBe(false);
  expect(replayBranch(isolated, changed.branch, catalog).ok).toBe(true);
  expect(random).toHaveBeenCalledTimes(5);
});

it('isolates malformed and contradictory leaves and reports a broken shared prefix on both paths', () => {
  const { route, entries, window, archive } = enterRoute();
  const fork = valueOf(forkBranch(readSaved(archive), route.branch, alternative, window, catalog));
  const good = passWindow(route), other = passWindow(fork);
  const records = [route.path[0], good.path[1], other.path[1]].map(saveNode);
  const saved = writeArchive(good.branch, { ...entries, nodes: records }, [other.branch]);
  for (const [index, change, code] of [
    [2, { phase: 'end' }, 'history-phase-invalid'], [2, { phase: null }, 'invalid-choice'],
    [0, { parentId: route.branch.tip }, 'parent-cycle'],
  ] as const) {
    const nodes = records.map((record, i) => i === index ? { ...record,
      executable: { ...record.executable, ...change } } : record);
    const read = valueOf(readArchive({ ...saved, nodes }));
    expect(replayBranch(read, other.branch, catalog)).toMatchObject({
      ok: false, diagnostic: { code, nodeId: records[index].executable.id } });
    expect(replayBranch(read, good.branch, catalog).ok).toBe(index !== 0);
    expect(read.nodes.every(node => node.historical.ok)).toBe(true);
  }
});

it('rejects missing forks, off-path window marks and duplicate branch revisions', () => {
  const { route, window, archive, entries } = enterRoute();
  const saved = readSaved(archive);
  const bad = { ...window, windowId: 'window:other' } as const;
  expect(forkBranch(saved, route.branch, alternative, bad, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'fork-point-invalid' } });
  expect(forkBranch(saved, route.branch, route.branch, window, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'duplicate-id' } });
  for (const [change, code] of [[{ fork: bad }, 'fork-point-invalid'],
    [{ criticalWindows: [bad.windowId] }, 'critical-window-missing']] as const) {
    const branch: Branch = { ...route.branch, ...change };
    expect(replayBranch(readSaved(writeArchive(branch, entries)), branch, catalog)).toMatchObject({
      ok: false, diagnostic: { code } });
  }
});
