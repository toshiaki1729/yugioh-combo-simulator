import { expect, it } from 'vitest';
import { applyNode, createInitialState, describePlayerEffect, forkBranch, replayBranch,
  type ClauseOutcome, type ExecutableNode, type RouteArchive } from '../../src/core';
import { commitBareProcedure, commitPlayerAction, getLandingProblem, getRouteArchive, getRouteStatus, recordLanding,
  startRouteSession, startWindowFork, undoPlayerAction, type ActionStep, type BareProcedure } from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { manualNotes } from '../core/helpers/describedScene';
import { effect, createTriggerCatalog } from '../core/helpers/historyNodes';
import { db, monster, scene, spellTrap } from './scene';

const route = scene();
const [a, b, spell, trap, field] = route.opening.hand.map(entry => entry.card.instanceId);
const [link, , , , xyz] = route.opening.remaining.extra.map(card => card.instanceId);
const normal: BareProcedure = { kind: 'normal', card: b, materials: [], destination: monster(0) };
const set: BareProcedure = { kind: 'spellTrapSet', card: spell, destination: spellTrap(4) };
const setField: BareProcedure = { kind: 'spellTrapSet', card: field, destination: { zone: 'fieldSpell', player: 'self' } };
const setTrap: BareProcedure = { ...set, card: trap, destination: spellTrap(3) };
const linkSummon: BareProcedure = { kind: 'link', card: link, destination: { zone: 'extraMonster', slot: 1 },
  materials: [b], position: 'attack' };
const overlay: BareProcedure = { kind: 'xyz', card: xyz, destination: monster(0), materials: [b], position: 'defense' };

function build(answers: BareProcedure[]) {
  return answers.reduce((current, answer) => valueOf(commitBareProcedure(current, answer)), route);
}

it('rejects a different opening version and reports an empty route', () => {
  expect(startRouteSession({ ...route.deck, revision: '2' }, route.opening, route.catalog, db.getCard))
    .toMatchObject({ ok: false, diagnostic: { code: 'different-deck-version' } });
  expect(getLandingProblem(route)?.code).toBe('empty-route');
  expect(getRouteStatus(route)).toEqual({ window: null, hasOpenChain: false, hasPendingTrigger: false, landing: undefined });
  expect(getRouteArchive(route)).toMatchObject({ ok: false, diagnostic: { code: 'empty-route' } });
  expect(undoPlayerAction(route)).toBe(route);
});

it('rolls back the inserted pass and preserves the recorded landing on refusal', () => {
  const landed = valueOf(recordLanding(build([normal])));
  const before = structuredClone(landed.state);
  const nodes = structuredClone(landed.nodes);
  const result = commitBareProcedure(landed, { ...normal, card: a });
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'normal-summon-exhausted', reason: expect.any(String) } });
  expect(landed.state).toEqual(before);
  expect(landed.nodes).toEqual(nodes);
  expect(landed.actions).toHaveLength(1);
  expect(landed.state.window?.kind).toBe('afterProcedure');
});

it('restores every prefix of three scripts and independently replays each remaining node', () => {
  const scripts = [[normal, set, linkSummon], [setField, normal, overlay, setTrap],
    [setTrap, setField, set, normal, overlay, { ...linkSummon, materials: [xyz] }]];
  for (const script of scripts) {
    let current = build(script);
    for (let length = script.length; length >= 0; length--) {
      const fresh = build(script.slice(0, length));
      expect(current.nodes).toEqual(fresh.nodes);
      expect(current.state).toEqual(fresh.state);
      expect(current.actions.map(action => action.nodeIds)).toEqual(fresh.actions.map(action => action.nodeIds));
      const played = current.nodes.reduce((state, node) => valueOf(applyNode(state, node.executable,
        current.catalog, 'replay')), createInitialState(current.opening));
      expect(current.state).toEqual(played);
      current = undoPlayerAction(current);
    }
  }
});

it('round trips a landing, forks at every window, and clears landings on commit and undo', () => {
  const current = build([normal, set, linkSummon]);
  const landed = valueOf(recordLanding(current));
  const landing = landed.nodes.at(-1)!.historical.landing!;
  expect(landed.nodes.map(row => row.executable)).toEqual(current.nodes.map(row => row.executable));
  expect(landing.cards).toEqual(expect.arrayContaining([
    expect.objectContaining({ instanceId: link, location: expect.objectContaining({ zone: 'extraMonster', slot: 1 }) }),
    expect.objectContaining({ instanceId: spell, location: expect.objectContaining({ ...spellTrap(4), face: 'down' }) }),
    expect.objectContaining({ instanceId: b, location: { zone: 'graveyard', player: 'self' } }),
  ]));
  const archive = valueOf(getRouteArchive(landed));
  const baseline = archive.branches[0];
  expect(baseline).toMatchObject({ tip: current.nodes.at(-1)!.executable.id, openingId: route.opening.id,
    context: route.deck.context, criticalWindows: [], memo: [], fork: null });
  const read = readSaved(archive);
  expect(valueOf(replayBranch(read, baseline, route.catalog)).state).toEqual(landed.state);
  expect(archive.nodes.at(-1)!.historical.landing).toEqual(landing);
  for (const { executable: { id, lifecycle } } of landed.nodes) {
    if (!('opens' in lifecycle)) continue;
    const result = valueOf(forkBranch(read, baseline, { id: 'branch:next', revision: '1' },
      { kind: 'window', nodeId: id, windowId: lifecycle.opens.id }, route.catalog));
    expect(result.state.window).toEqual(lifecycle.opens);
  }
  const extended = valueOf(commitBareProcedure(landed, setTrap));
  expect(extended.nodes.every(node => !node.historical.landing)).toBe(true);
  expect(undoPlayerAction(extended).nodes.at(-1)?.historical.landing).toBeUndefined();
  expect(undoPlayerAction(landed).nodes.every(node => !node.historical.landing)).toBe(true);
  expect(current.actions.map(action => action.nodeIds.length)).toEqual([1, 2, 2]);
});

const activate: ActionStep = ({ state, id, nextId }) => {
  const card = state.cards.find(card => card.instanceId === a)!;
  const source = { instanceId: a, location: card.location };
  const chainId = nextId('chain');
  const link = { id: nextId('link'), chainId, number: 1, source, committedAt: id, actor: 'self' as const,
    effect: describePlayerEffect(card, id, { domain: 'monster' }) };
  return { summary: 'test', checked: 'test', processing: manualNotes(id),
    lifecycle: { kind: 'activate', link, opens: { kind: 'link', chainId, linkId: link.id, id: nextId('window') },
      ...(state.window && { respondsTo: state.window }) } };
};

it('preserves the returned judgment, blocks an open-chain landing, and passes after chain closing', () => {
  let current = valueOf(commitPlayerAction(route, [activate]));
  const node = current.nodes[0];
  expect(node.historical.judgment).toEqual(valueWithJudgment(node.executable));
  expect(node.historical.labels).toEqual(['手動処理']);
  expect(getRouteStatus(current)).toMatchObject({ hasOpenChain: true, hasPendingTrigger: false, window: { kind: 'link' } });
  expect(recordLanding(current)).toMatchObject({ ok: false, diagnostic: { code: 'chain-open' } });
  current = valueOf(commitPlayerAction(current, [
    ({ state }) => ({ lifecycle: { kind: 'pass', window: state.window! }, summary: 'test', checked: 'test' }),
    ({ state }) => {
      const { link } = state.chain!.links[0];
      return { lifecycle: { kind: 'resolve', chainId: link.chainId, linkId: link.id, description: 'playerDescribed' },
        processing: manualNotes(link.committedAt), summary: 'test', checked: 'test' };
    },
    ({ state, nextId }) => ({ lifecycle: { kind: 'closeChain', chainId: state.chain!.id,
      opens: { kind: 'afterChain', chainId: state.chain!.id, id: nextId('window') } }, summary: 'test', checked: 'test' }),
  ]));
  expect(current.state.window?.kind).toBe('afterChain');
  const closed = current;
  current = valueOf(commitBareProcedure(current, normal));
  expect(current.nodes.at(-2)!.executable).toMatchObject({ actor: 'opponent', lifecycle: { kind: 'pass', window: closed.state.window } });
  expect(undoPlayerAction(current).state).toEqual(closed.state);
  const tip = valueOf(recordLanding(current)).nodes.at(-1)!;
  expect(tip.historical.labels).toEqual(['手動処理を含む']);
  expect(tip.historical.landing!.manualNodeIds).toEqual([node.executable.id]);

  function valueWithJudgment(executable: ExecutableNode) {
    const result = applyNode(route.state, executable, route.catalog, 'commit');
    if (!result.ok) throw new Error(result.diagnostic.reason);
    expect(result.judgment?.origin).toBe('manual');
    return result.judgment;
  }
});

it('requires the listed trigger before either passing or recording the landing', () => {
  const session = valueOf(startRouteSession(route.deck, route.opening, createTriggerCatalog(effect), db.getCard));
  const waiting = valueOf(commitPlayerAction(session, [({ state, nextId }) => ({
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') },
      triggerOrder: [{ source: { instanceId: a, location: state.cards[0].location }, effect }] },
    definitions: [effect], summary: 'test', checked: 'test',
  })]));
  expect(waiting.state.pendingTriggers).toHaveLength(1);
  expect(commitBareProcedure(waiting, normal)).toMatchObject({ ok: false, diagnostic: { code: 'trigger-pending' } });
  expect(recordLanding(waiting)).toMatchObject({ ok: false, diagnostic: { code: 'trigger-pending' } });
  expect(waiting.nodes).toHaveLength(1);
});

it('allocates fresh IDs after undo and beyond all IDs in the source archive', () => {
  const landed = valueOf(recordLanding(build([normal, set, linkSummon])));
  const archive = valueOf(getRouteArchive(landed));
  const first = landed.nodes[0].executable;
  if (first.lifecycle.kind !== 'procedure') throw new Error('procedure');
  const fork = valueOf(startWindowFork(archive, archive.index.baseline, { id: 'branch:trial', revision: '1' },
    { kind: 'window', nodeId: first.id, windowId: first.lifecycle.opens.id }, route.catalog, db.getCard));
  expect(fork.state).toEqual(build([normal]).state);
  expect(undoPlayerAction(fork)).toBe(fork);
  const retried = valueOf(commitBareProcedure(undoPlayerAction(landed), linkSummon));
  const sibling = valueOf(commitBareProcedure(fork, setTrap));
  function createdIds(archive: RouteArchive) {
    return archive.nodes.flatMap(({ executable: node }) => [
      node.id, ...('opens' in node.lifecycle ? [node.lifecycle.opens.id] : []),
      ...(node.fieldEntryOccurrences ?? []).map(entry => entry.occurrenceId),
    ]);
  }
  const reserved = new Set(createdIds(archive));
  for (const session of [retried, sibling]) {
    const newNodes = session.nodes.slice(-2);
    expect(createdIds({ ...archive, nodes: newNodes }).every(id => !reserved.has(id))).toBe(true);
  }
  const saved = valueOf(getRouteArchive(valueOf(recordLanding(sibling))));
  expect(saved.nodes.filter(node => reserved.has(node.executable.id))).toEqual(archive.nodes);
  const read = readSaved(saved);
  expect(valueOf(replayBranch(read, saved.index.baseline, route.catalog)).state).toEqual(landed.state);
  expect(valueOf(replayBranch(read, saved.branches[1], route.catalog)).state).toEqual(sibling.state);
});

it('shares the high-water mark across node, link, chain, window, result and restriction IDs', () => {
  const step: ActionStep = ({ state, nextId }) => {
    const candidates = state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
    const draws: ClauseOutcome['operations'] = [{ kind: 'draw', player: 'self',
      results: [{ kind: 'unknown', resultId: nextId('instance'), candidates }] }];
    return { summary: 'test', checked: 'test', lifecycle: { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: nextId('window') } },
      clauses: [{ clauseKey: 'draw', phase: 'procedure', choices: [], operations: draws, status: 'applied' }],
      memo: [{ document: nextId('restriction'), entry: 'test', status: 'recorded' }] };
  };
  function run(session: typeof route) {
    const first = valueOf(commitPlayerAction(session, [step]));
    return valueOf(commitPlayerAction(first, [activate]));
  }
  const first = run(route);
  const second = run(undoPlayerAction(undoPlayerAction(first)));
  function serials(session: typeof route) {
    return [...new Set(JSON.stringify(session.nodes).match(/(?:node|link|chain|instance|restriction|window):move-\d+/g))]
      .map(id => Number(id.split('-')[1]));
  }
  expect(new Set(serials(first)).size).toBe(8);
  expect(Math.min(...serials(second))).toBeGreaterThan(Math.max(...serials(first)));
});
