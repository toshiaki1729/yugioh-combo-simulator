import { beforeAll, expect, it } from 'vitest';
import { checkCatalogReferences, compareLandings, getArchivedLanding, projectLanding, readArchive, replayBranch,
  type LandingCard, type ReplayedBranch, type RouteArchive } from '../../src/core';
import { buildMediusBranches } from '../fixtures/routes/mediusBranches';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { academy, beast, diactorus, fineMelt, graflare, litera, medius, mediusWindow, memo } from '../fixtures/routes/artmageScenario';
import { unconfirmed } from '../fixtures/routes/evidence';
import { catalog } from './helpers/artmageScene';
import { valueOf } from './helpers/branchRoute';
import { faceUpExtra, graveyard } from './helpers/reducerBoards';

let saved: RouteArchive, baseline: ReplayedBranch;
const routes = new Map<string, ReplayedBranch>();
const ids = (cards: readonly LandingCard[]) => cards.map(c => c.identity.kind === 'known' ? c.identity.konamiId : null);
beforeAll(() => {
  saved = JSON.parse(JSON.stringify(buildMediusBranches()));
  const archive = valueOf(readArchive(saved));
  expect(archive.diagnostics).toEqual([]);
  baseline = valueOf(replayBranch(archive, archive.index.baseline, catalog));
  for (const branch of saved.branches.slice(1)) routes.set(branch.id, valueOf(replayBranch(archive, branch, catalog)));
});

it('shares the original five opening instances and pending Medius window across all three responses', () => {
  const original = JSON.parse(JSON.stringify(buildMediusBaselineRoute()));
  expect(saved.index.baseline).toEqual(original.index.baseline);
  expect(saved.nodes.slice(0, original.nodes.length)).toEqual(original.nodes);
  expect(saved.openings).toEqual(original.openings);
  expect(saved.openings).toHaveLength(1);
  expect(saved.index.rootOpenings).toHaveLength(1);
  expect(routes.size).toBe(3);
  const opening = saved.openings[0];
  for (const [name, id] of [['ash', 12950], ['impermanence', 13631], ['ogre', 11708]] as const) {
    const route = routes.get(`branch:medius-${name}`)!;
    expect(route.branch).toMatchObject({ fork: mediusWindow, openingId: opening.id });
    expect(route.path.slice(0, 2)).toEqual(baseline.path.slice(0, 2));
    expect(route.path[1].lifecycle).toMatchObject({ kind: 'activate', link: { id: 'link:medius', number: 1 },
      opens: { id: 'window:medius' } });
    const response = route.path[2];
    expect(response).toMatchObject({ parentId: mediusWindow.nodeId, actor: 'opponent', lifecycle: {
      kind: 'activate', link: { number: 2, effect: { konamiId: id } },
      respondsTo: { id: mediusWindow.windowId, linkId: 'link:medius' } } });
    expect(response.premises[0]).toMatchObject({ kind: 'introduce',
      cards: [{ instanceId: `instance:${name}`, identity: { konamiId: id }, location: { zone: 'hand', player: 'opponent' } }] });
    expect(response.premises[0].requiredConditions?.length).toBeGreaterThan(0);
    expect(route.state.cards.filter(c => c.owner === 'opponent')).toMatchObject([{ instanceId: `instance:${name}`,
      location: { zone: 'graveyard', player: 'opponent' } }]);
    expect(route.state.cards.filter(c => route.state.reserved.includes(c.instanceId) && c.location.zone === 'hand')
      .map(c => c.instanceId)).toEqual(opening.hand.slice(2).map(row => row.card.instanceId));
  }
});

it.each(['ash', 'impermanence'] as const)('records the distinct %s negation and stops without a recruit', name => {
  const route = routes.get(`branch:medius-${name}`)!;
  const [response, mediusResult] = route.path.filter(node => node.lifecycle.kind === 'resolve');
  const operations = response.clauses.flatMap(row => row.operations);
  if (name === 'ash') {
    expect(operations).toEqual([{ kind: 'negateEffect', linkId: 'link:medius' }]);
    expect(route.state.negatedEffects).toEqual([]);
  } else {
    const occurrence = { instanceId: saved.openings[0].hand[0].card.instanceId,
      occurrenceId: expect.any(String) };
    expect(operations).toMatchObject([{ kind: 'negateInstance', occurrence, duration: 'endOfTurn' }]);
    expect(route.state.negatedEffects).toMatchObject([{ occurrence, duration: 'endOfTurn' }]);
    expect(route.path[2].premises[0].requiredConditions).toContainEqual({ kind: 'absent',
      selector: { side: 'actor', zones: ['monster', 'extraMonster', 'spellTrap', 'fieldSpell'] } });
  }
  expect(mediusResult.lifecycle).toMatchObject({ kind: 'resolve', linkId: 'link:medius' });
  for (const row of mediusResult.clauses) expect(row).toMatchObject({ status: 'skipped', operations: [],
    code: name === 'ash' ? 'link-effect-negated' : 'instance-effects-negated' });
  expect(route.state.manualNodeIds).toEqual([]);
  expect(route.state.cards.filter(card => card.location.zone === 'monster')).toMatchObject([{ identity: { konamiId: medius } }]);
  expect(route.state.players.self.remainingDeckCount).toBe(35);
  expect(route.branch.notes?.stopReason).toContain('この手順を止めました。');
});

it('destroys Medius, resolves link 1 at memo 191 and ends at the manual procedure of memo 192', () => {
  const route = routes.get('branch:medius-ogre')!;
  const [destroy, recruit] = route.path.filter(node => node.lifecycle.kind === 'resolve');
  expect(destroy.memo).toEqual(memo(8));
  expect(destroy.clauses.flatMap(row => row.operations)).toMatchObject([{ kind: 'move', reason: 'destroy',
    card: { instanceId: saved.openings[0].hand[0].card.instanceId }, to: graveyard }]);
  const card = (id: number) => route.state.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === id)!;
  expect(card(medius).location).toEqual(graveyard);
  expect(recruit).toMatchObject({ memo: memo(191), processing: { mode: 'automatic' }, lifecycle: { kind: 'resolve', linkId: 'link:medius' } });
  expect(recruit.clauses.flatMap(row => row.operations)).toMatchObject([{ kind: 'summon', method: 'special',
    card: { instanceId: card(22520).instanceId, location: { zone: 'deck' } } }, { kind: 'shuffle' }]);
  const final = route.path.at(-1)!;
  expect(final.memo).toEqual(memo(192));
  const discard = saved.openings[0].hand[1].card.instanceId;
  expect(final.clauses.flatMap(row => row.operations)).toMatchObject([
    { kind: 'move', card: { instanceId: discard, location: { zone: 'hand' } }, to: graveyard, reason: 'discard' },
    { kind: 'move', card: { instanceId: card(22520).instanceId, location: { zone: 'monster' } }, reason: 'release', to: faceUpExtra },
    { kind: 'summon', method: 'special', card: { instanceId: card(22138).instanceId }, to: { zone: 'monster' } }]);
  expect(card(22520).location).toEqual(faceUpExtra);
  expect(card(22138).location.zone).toBe('monster');
  expect(route.state.cards.find(c => c.instanceId === discard)?.location).toEqual(graveyard);
  expect(route.state.manualNodeIds).toEqual([final.id]);
  expect(final.processing).toMatchObject({ mode: 'manual', manualClauses: [{ clauseKey: 'verify-summon-limit' }, { clauseKey: 'verify-tribute' }] });
  expect(route.branch.memo).toEqual([...memo(3, 8, 191, 192), { ...memo(193)[0], status: 'unexplored' }]);
  expect(route.branch.notes?.stopReason).toContain('「省略」');
});

it.each(['ash', 'impermanence', 'ogre'] as const)('compares the archived %s landing against the revision-1 baseline', name => {
  const route = routes.get(`branch:medius-${name}`)!;
  const landing = projectLanding(route, saved.index.baseline, catalog);
  const historical = saved.nodes.find(node => node.executable.id === route.branch.tip)!.historical;
  expect(getArchivedLanding(historical, route.branch)).toEqual(landing);
  expect(historical.landing?.interruptionDetails).toEqual([]);
  expect(landing.interruptionDetails).toEqual([]);
  expect(landing.unresolved).toContain('この着地点に残る妨害は未確認です。');
  const response = saved.nodes.find(node => node.executable.id === `node:resolve-${name}`)!;
  const trapName = { ash: '灰流うらら', impermanence: '無限泡影', ogre: '幽鬼うさぎ' }[name];
  expect(response.historical.summary).toContain(trapName);
  expect(landing.baseline).toEqual({ id: 'branch:medius-baseline', revision: '1', tip: 'node:close-chain:fine-melt' });
  const diff = valueOf(compareLandings(projectLanding(baseline, saved.index.baseline, catalog), landing));
  const monsters = diff.zones.find(row => row.zone === 'monster')!;
  expect(ids(monsters.removed).sort()).toEqual([diactorus, graflare, litera, fineMelt].sort());
  expect(ids(monsters.added)).toEqual([name === 'ogre' ? 22138 : medius]);
  expect(ids(diff.zones.find(row => row.zone === 'fieldSpell')!.removed)).toEqual([academy]);
  expect(ids(diff.zones.find(row => row.zone === 'graveyard')!.removed)).toContain(beast);
  expect(diff.negatedEffects.added).toHaveLength(name === 'impermanence' ? 1 : 0);
  expect(diff.hand.reserved).toEqual({ added: [], removed: [] });
  expect(diff.hand.available.removed.map(c => c.instanceId)).toContain('instance:draw');
  expect(diff.hand.available.added.map(c => c.instanceId)).toEqual(name === 'ogre' ? [] : [saved.openings[0].hand[1].card.instanceId]);
  if (name === 'ogre') expect(ids(diff.zones.find(row => row.zone === 'extra')!.added)).toContain(22520);
});

it('archives traceable OCG sources for each response and leaves MD reproduction unconfirmed', () => {
  expect(checkCatalogReferences(saved, catalog)).toEqual([]);
  const sources = new Map(saved.evidence.map(row => [row.id, row]));
  for (const row of saved.evidence) for (const ref of row.derivedFrom) expect(sources.has(ref)).toBe(true);
  for (const route of routes.values()) {
    expect(route.branch.notes?.unresolved).toContain(unconfirmed);
    const application = sources.get(route.path[2].premises[0].evidenceIds[0])!;
    expect(application).toMatchObject({ kind: 'application', isUnconfirmed: true, context: { format: 'MD' } });
    expect(application.premises).toContain(unconfirmed);
    for (const node of route.path.slice(2)) {
      const historical = saved.nodes.find(row => row.executable.id === node.id)!.historical;
      expect(historical.judgment.evidenceIds).toContain(application.id);
      for (const id of historical.judgment.evidenceIds) expect(sources.has(id)).toBe(true);
    }
  }
  for (const id of [medius, 12950, 13631, 11708, 22520, 22138]) {
    expect(sources.get(`card-${id}`)).toMatchObject({ kind: 'cardText', url: expect.stringContaining(`cid=${id}`) });
    expect(sources.get(`supplement-${id}`)).toMatchObject({ kind: 'supplement', url: expect.stringContaining(`cid=${id}`) });
  }
  expect(sources.get('qa-19925')).toMatchObject({ kind: 'officialQa', url: expect.stringContaining('fid=19925') });
});
