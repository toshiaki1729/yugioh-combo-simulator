import { expect, it } from 'vitest';
import {
  applyNode, checkCatalogReferences, correctSharedStep, createRouteArchive, decodeExecutableNode, decodeGameState, decodeHistoryNode,
  forkBranch, getProcessingLabels, projectLanding, readArchive, recheckManualNode, rejudgeBranch, replayBranch,
  type Branch, type Catalog, type HistoryNode,
} from '../../src/core';
import { alternative, catalog as authored, deck, readSaved, saveNode, valueOf } from './helpers/branchRoute';
import { closeStep, commitRecord, describedActivation, openingScene, passStep, resolutionStep } from './helpers/describedScene';
import { clause } from './helpers/historyNodes';
import { context, hand, move } from './helpers/reducerBoards';

function manualRoute(catalog: Catalog) {
  const { state, opening } = openingScene();
  const input = describedActivation(state);
  const activation = commitRecord(state, input, catalog);
  expect(activation.value.chain?.links).toMatchObject([{ link: { source: input.lifecycle.link.source }, status: 'pending' }]);
  expect(activation.value.window).toEqual(input.lifecycle.opens);
  expect(valueOf(decodeGameState(activation.value))).toEqual(activation.value);
  expect(activation.value.cards[0].location.zone).toBe('graveyard');
  const passed = commitRecord(activation.value, passStep(activation.value), catalog);
  expect(passed.value.window).toBeNull();
  const target = state.cards.filter(card => card.location.zone === 'deck').at(-1)!;
  const node = resolutionStep(passed.value, [clause('search', 'resolution', move(target, hand, 'addToHand', 'effect'))]);
  expect(applyNode(passed.value, { ...node, processing: { mode: 'automatic' } }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'description-needs-manual' } });
  const resolved = commitRecord(passed.value, node, catalog);
  const closed = commitRecord(resolved.value, closeStep(resolved.value), catalog);
  expect(closed.value).toMatchObject({ window: { kind: 'afterChain' }, chain: null });
  expect(closed.value.cards.find(card => card.instanceId === target.instanceId)?.location).toEqual(hand);
  expect(closed.value.players.self.remainingDeckCount).toBe(state.players.self.remainingDeckCount! - 1);
  for (const result of [activation, resolved]) {
    expect(result.judgment).toMatchObject({ origin: 'manual', status: '自動判定未対応', finding: { code: 'description-processed' } });
    expect(recheckManualNode(result.executable, catalog).status).toBe('not-verifiable');
    expect(getProcessingLabels(result.executable.processing, [])).toEqual(['手動処理']);
    expect(checkCatalogReferences(result.executable, { cards: [], evidence: [] })).toEqual([]);
  }
  const branch: Branch = { ...alternative, id: 'branch:baseline', tip: closed.executable.id,
    context: deck.context, openingId: opening.id, fork: null, criticalWindows: [input.lifecycle.opens.id], memo: [] };
  const nodes: HistoryNode[] = [activation, passed, resolved, closed].map(result => {
    const node = saveNode(result.executable);
    if (result.judgment) node.historical.judgment = result.judgment;
    return node;
  });
  const landing = projectLanding({ state: closed.value, branch, path: nodes.map(n => n.executable) }, branch, catalog);
  expect(landing.manualNodeIds).toEqual([input.id]);
  nodes.at(-1)!.historical.landing = landing;
  const entries = { decks: [deck], openings: [opening], nodes, evidence: catalog.evidence };
  const archive = valueOf(createRouteArchive(branch, entries));
  const read = readSaved(archive);
  const window = { kind: 'window', nodeId: input.id, windowId: input.lifecycle.opens.id } as const;
  const fork = valueOf(forkBranch(read, branch, alternative, window, catalog));
  expect(fork.state).toEqual(activation.value);
  return { archive, branch, entries, read, fork, closed, activation, resolved, landing, catalog };
}

it.each([false, true])('replays and forks a described ② and rechecks with authored ① present (initially authored: %s)', hasAuthored => {
  const withFirst = { ...authored, cards: authored.cards.map(card => ({ ...card,
    effects: card.effects.slice(0, 1).map(effect => ({ ...effect, printedLabel: '①' })) })) };
  const route = manualRoute(hasAuthored ? withFirst : context.catalog);
  const { read, branch, catalog, landing, archive, closed, activation, resolved } = route;
  expect(projectLanding(valueOf(replayBranch(read, branch, catalog)), branch, catalog)).toEqual(landing);
  expect(valueOf(replayBranch(read, branch, catalog)).state).toEqual(closed.value);
  expect(archive.nodes.at(-1)!.historical.labels).toEqual(['手動処理を含む']);
  const report = valueOf(rejudgeBranch(read, branch, withFirst));
  expect(report.blockedAt).toBeUndefined();
  expect(report.manual).toEqual([activation, resolved].map(result => ({
    nodeId: result.executable.id, status: 'not-verifiable' })));
  expect(report.changed.filter(row => row.current.judgment.status === '合法')).toEqual([]);
  for (const row of archive.nodes) expect(valueOf(decodeHistoryNode(row))).toEqual(row);
});

it('compares the described source and label across choice forks with fresh activation IDs', () => {
  const { state, opening } = openingScene();
  const choose = (name: string, value: string, label = '②') => {
    const node = describedActivation(state, state.cards[0], 'self', { domain: 'monster' }, name);
    return { ...node, lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link,
      effect: { ...node.lifecycle.link.effect, printedLabel: label } } }, clauses: [
      { ...node.clauses[0], choices: [{ kind: 'option' as const, choiceKey: 'option', optionKey: value }] },
    ] };
  };
  const first = commitRecord(state, choose('first', 'a'));
  const branch: Branch = { id: 'branch:source', revision: '1', tip: first.executable.id,
    context: deck.context, openingId: opening.id, fork: null, criticalWindows: [], memo: [] };
  const entries = { decks: [deck], openings: [opening], nodes: [saveNode(first.executable)], evidence: [] };
  const read = readSaved(valueOf(createRouteArchive(branch, entries)));
  const point = { kind: 'choice', nodeId: branch.tip, choiceKey: 'option' } as const;
  const fork = (label: string) => forkBranch(read, branch, alternative,
    { ...point, alternative: choose('second', 'b', label) }, context.catalog);
  expect(fork('①')).toMatchObject({ ok: false, diagnostic: { code: 'fork-point-invalid' } });
  const next = valueOf(fork('②'));
  const saved = valueOf(createRouteArchive(branch, { ...entries,
    nodes: [...entries.nodes, saveNode(next.path[0])] }, [next.branch]));
  expect(valueOf(replayBranch(readSaved(saved), next.branch, context.catalog)).state).toEqual(next.state);
  const edit = choose('first', 'a', '③');
  const corrected = valueOf(correctSharedStep(saved, { kind: 'replace', node: edit }, '2', context.catalog));
  expect(corrected.branches.map(entry => entry.replay.ok)).toEqual([true, true]);
});

it('replays the same description after the core assigns a revised node ID', () => {
  const { archive, activation, catalog } = manualRoute(context.catalog);
  const corrected = valueOf(correctSharedStep(archive, { kind: 'replace', node: activation.executable }, '2', catalog));
  expect(corrected.branches.map(result => result.replay.ok)).toEqual([true]);
  const read = readSaved(corrected.archive);
  for (const entry of read.branches) {
    const branch = valueOf(entry);
    expect(replayBranch(read, branch, catalog).ok).toBe(true);
  }
});

it('commits an opponent response at the described link window and resolves both links in reverse order', () => {
  const { read, branch, fork, closed, catalog } = manualRoute(context.catalog);
  const state = fork.state;
  const ghost = { instanceId: 'instance:response', identity: { kind: 'known', konamiId: 90001 },
    owner: 'opponent', location: { zone: 'hand', player: 'opponent' } } as const;
  const original = describedActivation(state, { ...ghost, knownTo: ['opponent'] }, 'opponent', { domain: 'monster' }, 'reply');
  const reply = { ...original, premises: [{ kind: 'introduce' as const, cards: [ghost], assumptions: [], evidenceIds: [] }] };
  const second = commitRecord(state, reply, catalog).value;
  expect(second.chain?.links.map(row => row.link.number)).toEqual([1, 2]);
  const passed = commitRecord(second, passStep(second), catalog).value;
  const replyResolution = resolutionStep(passed);
  const resolved = commitRecord(passed, { ...replyResolution, id: 'node:reply-result' }, catalog).value;
  const final = commitRecord(resolved, resolutionStep(resolved), catalog).value;
  expect(final.chain?.links.map(row => row.status)).toEqual(['resolved', 'resolved']);
  expect(commitRecord(final, closeStep(final), catalog).value.chain).toBeNull();
  expect(valueOf(replayBranch(read, branch, catalog)).state).toEqual(closed.value);
});

it.each(['source', 'playerChoice', 'evidenceNote'] as const)('isolates a malformed %s from its historical view and sibling', key => {
  const { catalog, branch, fork, entries, resolved, activation } = manualRoute(context.catalog);
  const archive = valueOf(createRouteArchive(branch, entries, [fork.branch]));
  const raw = JSON.parse(JSON.stringify(archive));
  const bad = raw.nodes.find((n: HistoryNode) => n.executable.id === resolved.executable.id);
  if (key === 'source') {
    bad.executable.lifecycle = structuredClone(activation.executable.lifecycle);
    delete bad.executable.lifecycle.link.source;
  } else bad.executable.processing[key] = '  ';
  expect(decodeExecutableNode(bad.executable)).toMatchObject({ ok: false, diagnostic: { path: expect.arrayContaining([key]) } });
  const read = valueOf(readArchive(raw));
  const damaged = read.nodes.find(n => n.historical.ok && n.historical.value.nodeId === resolved.executable.id)!;
  expect(damaged.historical.ok).toBe(true);
  expect(damaged.executable.ok).toBe(false);
  expect(replayBranch(read, branch, catalog).ok).toBe(false);
  expect(valueOf(replayBranch(read, fork.branch, catalog)).state).toEqual(activation.value);
});
