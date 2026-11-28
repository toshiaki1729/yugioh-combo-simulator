import { expect, it } from 'vitest';
import { readArchive, replayBranch } from '../../src/core';
import { answerMoveDraft, commitPlayerAction, getRouteArchive, recordLanding, startMoveDraft,
  startWindowFork, type DraftAnswer, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { response, effect } from '../core/helpers/historyNodes';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { ram } from '../fixtures/routes/zoodiacScenario';
import { reproduceZoodiac } from './reproduceZoodiac';
import { instance, play } from './routeChoices';
import { confirm } from './chainScene';
import { clause, definition, select, hand } from './draftScene';
import { scene } from './scene';

const notes: DraftAnswer = { kind: 'notes', notes: { playerChoice: '手札を公開します。', evidenceNote: '本文を確認しました。' } };
const resolution = { kind: 'resolution' } as const;

function resolveDescribed(route: RouteSession) {
  const source = route.opening.hand[0].card.instanceId;
  return confirm(route, [select('reveal'), select(source), select('opponent'), select('finish'), notes]
    .reduce(answerMoveDraft, startMoveDraft(resolution)));
}

function describedRoute() {
  const route = scene();
  const source = route.opening.hand[0].card.instanceId;
  const draft = startMoveDraft({ kind: 'manualActivation', source, description: { domain: 'monster' } });
  return resolveDescribed(confirm(route, [select('finish'), notes].reduce(answerMoveDraft, draft)));
}

it.each(['defined', 'player-described'] as const)('continues a %s window and reopens both branches', kind => {
  const route = kind === 'defined' ? reproduceZoodiac(buildZoodiacSuenRoute()) : describedRoute();
  const baseline = valueOf(recordLanding(route));
  const archive = valueOf(getRouteArchive(baseline));
  const originalNodes = structuredClone(archive.nodes);
  const { id: nodeId, lifecycle } = route.nodes.find(row => row.executable.lifecycle.kind === 'activate')!.executable;
  if (lifecycle.kind !== 'activate') throw Error('Missing activation');
  const sibling = { id: 'branch:opponent', revision: '1' } as const;
  const responseEffect = definition([clause('cost', { kind: 'move', reason: 'discard', cause: 'cost',
    selector: hand, to: 'graveyard' }), clause('pay', { kind: 'payLifePoints', amount: 500, payer: 'actor' },
    { phase: 'resolution' })], { ...effect, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const template = scene().catalog.cards.find(card => card.konamiId === effect.konamiId)!;
  const evidence = { id: 'evidence', kind: 'application' as const, context: route.deck.context,
    sourceRevision: '1', isUnconfirmed: true, url: 'urn:test:response', premises: [], derivedFrom: [] };
  const catalog = { ...route.catalog, evidence: [...route.catalog.evidence, evidence],
    cards: [...route.catalog.cards.filter(card => card.konamiId !== template.konamiId),
    { ...template, effects: [responseEffect] }] };
  const fork = valueOf(startWindowFork(archive, archive.index.baseline, sibling,
    { kind: 'window', nodeId, windowId: lifecycle.opens.id }, catalog, route.getCard));
  const answered = valueOf(commitPlayerAction(fork, [({ nextId, state, id }) => {
    const opponent = response(state, nextId('instance').slice('instance:'.length));
    const link = { ...opponent.lifecycle.link, chainId: state.chain!.id,
      id: nextId('link'), committedAt: id };
    return { actor: opponent.actor, premises: opponent.premises, clauses: opponent.clauses,
      definitions: [link.effect], summary: 'response', checked: 'response',
      lifecycle: { ...opponent.lifecycle, link, opens: { kind: 'link', id: nextId('window'),
        chainId: link.chainId, linkId: link.id } } };
  }]));
  const half = play(answered, resolution);
  const continued = kind === 'defined' ? play(half, resolution, { cards: { send: instance(half, ram) } })
    : resolveDescribed(half);
  const result = valueOf(getRouteArchive(valueOf(recordLanding(continued))));
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(result))));
  expect(read.diagnostics).toEqual([]);
  const original = valueOf(replayBranch(read, archive.index.baseline, catalog));
  const alternative = valueOf(replayBranch(read, sibling, catalog));
  expect(original.branch.tip).toBe(archive.branches[0].tip);
  expect(original.state).toEqual(baseline.state);
  expect(result.nodes.slice(0, originalNodes.length)).toEqual(originalNodes);
  expect(alternative.state).toEqual(continued.state);
  expect(alternative.state.players.opponent.lifePoints).toBe(original.state.players.opponent.lifePoints - 500);
  expect(alternative.state.cards.some(card => card.owner === 'opponent' && card.location.zone === 'graveyard')).toBe(true);
  expect(alternative.state.chain).toBeNull();
  expect(alternative.path.at(-1)?.lifecycle.kind).toBe('closeChain');
  const suffix = continued.nodes.slice(fork.nodes.length);
  expect(result.nodes).toHaveLength(originalNodes.length + suffix.length);
  const previous = JSON.stringify(originalNodes);
  for (const row of suffix) {
    const point = row.executable.lifecycle;
    const introduced = [row.executable.id, ...('opens' in point ? [point.opens.id] : []),
      ...(point.kind === 'activate' ? [point.link.id, point.link.source.instanceId] : [])];
    for (const id of introduced) expect(previous).not.toContain(JSON.stringify(id));
  }
});
