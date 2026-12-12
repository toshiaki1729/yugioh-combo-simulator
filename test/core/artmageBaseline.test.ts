import { beforeAll, expect, it } from 'vitest';
import {
  applyNode, checkCatalogReferences, createInitialState, CURRENT_EVALUATOR_VERSION, forkBranch, getArchivedLanding,
  projectLanding, readArchive, replayBranch, type GameState, type NodeId, type ReplayedBranch, type RouteArchive,
} from '../../src/core';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, maecenas, medius, mediusWindow, memo, scenario }
  from '../fixtures/routes/artmageScenario';
import { unconfirmed } from '../fixtures/routes/evidence';
import { catalog, getEffect } from './helpers/artmageScene';
import { valueOf } from './helpers/branchRoute';
import { graveyard, hand } from './helpers/reducerBoards';

let saved: RouteArchive;
let route: ReplayedBranch;
const after = new Map<NodeId, GameState>();

beforeAll(() => {
  saved = JSON.parse(JSON.stringify(buildMediusBaselineRoute()));
  const archive = valueOf(readArchive(saved));
  expect(archive.diagnostics).toEqual([]);
  route = valueOf(replayBranch(archive, archive.index.baseline, catalog));
  let state = createInitialState(saved.openings[0]);
  for (const node of route.path) {
    state = valueOf(applyNode(state, node, catalog, 'replay'));
    after.set(node.id, state);
  }
});

it('ties every baseline node to the original memo path and binds memo 9 to Beast ②', () => {
  const entries = route.path.flatMap(node => {
    expect(node.versions.evaluator).toBe(CURRENT_EVALUATOR_VERSION);
    expect(node.memo.length).toBeGreaterThan(0);
    for (const ref of node.memo) expect(ref).toEqual(memo(Number(ref.entry))[0]);
    return node.memo.map(ref => Number(ref.entry));
  });
  expect([...new Set(entries)]).toEqual([
    2, 3, 47, 4, 9, 48, 10, 11, 107, 12, 108, 13, 14, 17, 20, 21, 27, 28, 29, 30, 32, 33, 36, 37, 38, 39,
  ]);
  expect(route.path.find(node => node.memo[0].entry === '9')?.lifecycle).toMatchObject({
    kind: 'activate', link: { effect: { konamiId: beast, effectKey: 'fusion-summon', printedLabel: '②' } },
  });
  expect(route.path.at(-1)?.memo).toEqual(memo(39));
  for (const [id, entry] of [['node:burnish', 27], ['node:pass-link:burnish', 28], ['node:resolve-link:burnish', 28]] as const) {
    expect(route.path.find(node => node.id === id)?.memo).toEqual(memo(entry));
  }
});

it('reopens the revision-1 comparison landing and forks at the pending Medius ① response', () => {
  const baseline = saved.index.baseline;
  expect(baseline).toEqual({ id: 'branch:medius-baseline', revision: '1', tip: 'node:close-chain:fine-melt' });
  const landing = projectLanding(route, baseline, catalog);
  const view = saved.nodes.find(node => node.executable.id === baseline.tip)!.historical;
  expect(getArchivedLanding(view, route.branch)).toEqual(landing);
  expect(landing.baseline).toEqual(baseline);
  expect(landing.goal?.result).toBe('reached');
  const archive = valueOf(readArchive(saved));
  const fork = valueOf(forkBranch(archive, baseline, { id: 'branch:response', revision: '1' }, mediusWindow, catalog));
  expect(fork.branch.openingId).toBe(route.branch.openingId);
  expect(fork.path.map(node => node.id)).toEqual(['node:normal-medius', 'node:medius']);
  expect(fork.state.window).toEqual({ kind: 'link', id: 'window:medius', chainId: 'chain:medius', linkId: 'link:medius' });
  expect(fork.state.chain?.links).toMatchObject([{ status: 'pending', link: { number: 1, effect: { konamiId: medius } } }]);
  expect(fork.state.manualNodeIds).toEqual([]);
});

it('reveals the selected deck card before the memo 21 Set and preserves its identity for the opponent', () => {
  const id = 'node:resolve-link:set-spell';
  const state = after.get(id)!;
  const view = projectLanding({ ...route, state }, saved.index.baseline, catalog, 'opponent');
  const set = view.cards.find(card => card.location.zone === 'spellTrap')!;
  expect(state.cards.find(card => card.instanceId === set.instanceId)).toMatchObject({
    knownTo: expect.arrayContaining(['opponent']), identity: { kind: 'known', konamiId: burnish },
  });
  expect(set).toMatchObject({ location: { zone: 'spellTrap', face: 'down', slot: 0 },
    identity: { kind: 'known', konamiId: burnish } });
  const original = route.path.find(node => node.id === id)!;
  const index = original.clauses.findIndex(clause => clause.clauseKey === 'reveal-before-set');
  expect(original.clauses[index].operations).toEqual([{ kind: 'reveal', toPlayer: 'opponent',
    card: { instanceId: set.instanceId, location: { player: 'self', zone: 'deck' } } }]);
  expect(index).toBeLessThan(original.clauses.findIndex(clause => clause.clauseKey === 'set-spell-trap'));
  const parent = after.get(original.parentId!)!;
  const wrong = parent.cards.find(card => card.location.zone === 'deck' && card.instanceId !== set.instanceId)!;
  const change = (clauses: typeof original.clauses) => applyNode(parent, { ...original, clauses }, catalog);
  expect(change(original.clauses.filter((_, i) => i !== index)).ok).toBe(false);
  expect(change(original.clauses.map((clause, i) => i === index ? { ...clause, operations: [
    { kind: 'reveal', toPlayer: 'opponent', card: wrong }] } : clause))).toMatchObject({
    ok: false, diagnostic: { code: 'clause-choice-invalid' } });
});

it('replays Medius baseline steps 1–7 with one manual resolution and five opponent-confirmed searches', () => {
  for (const id of ['node:fusion', 'node:resolve-link:fusion']) {
    expect(saved.nodes.find(row => row.executable.id === id)?.historical.judgment.status).toBe('合法');
  }
  const manual = saved.nodes.flatMap(({ executable, historical }) => {
    if (executable.processing.mode !== 'manual') return [];
    expect(historical.labels).toContain('手動処理');
    expect(historical.judgment.origin).toBe('manual');
    const clauses = executable.processing.manualClauses!;
    for (const { effect, clauseKey } of clauses) {
      expect(getEffect(effect.konamiId, effect.effectKey, effect.revision).clauses
        .find(clause => clause.key === clauseKey)?.capability).toBe('unsupported');
    }
    return [[executable.id, clauses.map(clause => clause.clauseKey)]];
  });
  expect(manual).toEqual([
    ['node:resolve-link:set-spell', ['select-set-zone']],
  ]);
  const manualIds = manual.map(([id]) => id);
  expect(route.state.manualNodeIds).toEqual(manualIds);
  const tip = saved.nodes.at(-1)!.historical;
  expect(tip.labels).toContain('手動処理を含む');
  expect(tip.landing?.manualNodeIds).toEqual(manualIds);
  for (const [konamiId, tag] of [[academy, 'beast-search'], [graflare, `declare-${graflare}`],
    [maecenas, 'burnish'], [litera, `declare-${litera}`], [fineMelt, `declare-${fineMelt}`]] as const) {
    expect(after.get(`node:resolve-link:${tag}`)!.cards).toContainEqual(expect.objectContaining({
      identity: { kind: 'known', konamiId }, location: hand, knownTo: ['self', 'opponent'],
    }));
  }
});

it('keeps the opening cost and all three moves of the same Maecenas instance distinct', () => {
  const [opening] = saved.openings;
  expect(saved.decks[0]).toMatchObject({ deckId: 'artmage-doomz', registration: 'partial', mainTotal: 40 });
  expect(opening.method).toBe('specified');
  expect(opening.hand.map(entry => entry.use)).toEqual(['available', 'available', 'reserved', 'reserved', 'reserved']);
  expect(opening.hand[0].card.identity).toEqual({ kind: 'known', konamiId: medius });
  expect(opening.hand[1].card.identity).toEqual({ kind: 'anonymous', attributes: { kinds: ['spell', 'trap'] } });
  const opener = opening.hand[1].card.instanceId;
  const recovered = opening.remaining.main.find(card => card.identity.kind === 'known' && card.identity.konamiId === maecenas)!.instanceId;
  expect(recovered).not.toBe(opener);
  for (const [nodeId, key, id, from, to, reason, cause] of [
    [`node:declare-${graflare}`, 'discard', opener, hand, graveyard, 'discard', 'cost'],
    [`node:declare-${litera}`, 'discard', recovered, hand, graveyard, 'discard', 'cost'],
    ['node:resolve-link:litera', 'recover', recovered, graveyard, hand, 'addToHand', 'effect'],
    [`node:declare-${fineMelt}`, 'discard', recovered, hand, graveyard, 'discard', 'cost'],
  ] as const) {
    const clause = route.path.find(node => node.id === nodeId)!.clauses.find(clause => clause.clauseKey === key)!;
    expect(clause.operations).toEqual([{ kind: 'move', card: { instanceId: id, location: from }, to, reason, cause }]);
    expect(after.get(nodeId)!.cards.find(card => card.instanceId === id)?.location).toEqual(to);
  }
});

it('conserves the deck and hand through memo 39 with four monsters, Academy and one unknown draw', () => {
  const [opening] = saved.openings;
  const landing = projectLanding(route, saved.index.baseline, catalog);
  const field = landing.cards.filter(card => ['monster', 'fieldSpell', 'spellTrap', 'extraMonster', 'pendulum'].includes(card.location.zone));
  expect(field.map(card => [card.location.zone, card.identity.kind === 'known' && card.identity.konamiId]).sort()).toEqual([
    ['fieldSpell', academy], ['monster', fineMelt], ['monster', graflare], ['monster', litera], ['monster', diactorus],
  ].sort());
  expect(landing.declarations.map(row => [row.historyKey, row.konamiId])).toEqual(
    [graflare, litera, fineMelt].map(id => ['artmage-academy-declarations', id]));
  const reserved = opening.hand.filter(entry => entry.use === 'reserved').map(entry => entry.card.instanceId);
  for (const state of after.values()) {
    expect(state.cards).toHaveLength(42);
    expect(new Set(state.cards.map(card => card.instanceId)).size).toBe(42);
    expect(state.cards.filter(card => card.location.zone === 'deck')).toHaveLength(state.players.self.remainingDeckCount!);
    expect(state.cards.filter(card => reserved.includes(card.instanceId) && card.location.zone === 'hand')).toHaveLength(3);
  }
  expect(opening.remaining.main).toHaveLength(35);
  expect(route.state.players.self.remainingDeckCount).toBe(27);
  const finalHand = landing.cards.filter(card => card.location.zone === 'hand');
  expect(finalHand).toHaveLength(4);
  expect(finalHand.filter(card => card.use === 'reserved').map(card => card.instanceId)).toEqual(reserved);
  const candidates = after.get('node:pass-link:fine-melt')!.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
  expect(candidates).toHaveLength(28);
  const draw = finalHand.find(card => card.use === 'available')!;
  expect(draw.instanceId).toBe('instance:draw');
  expect(draw.identity.kind).toBe('unresolved');
  if (draw.identity.kind === 'unresolved') expect([...draw.identity.candidates].sort()).toEqual(candidates.sort());
});

it('archives the paper OCG evidence and leaves MD reproduction and the draw unconfirmed', () => {
  expect(checkCatalogReferences(saved, catalog)).toEqual([]);
  expect(saved.decks[0].context).toEqual({ format: 'MD' });
  expect(route.branch.context).toEqual(saved.decks[0].context);
  expect(route.branch.notes?.unresolved).toContain(unconfirmed);
  const sources = new Map(saved.evidence.map(entry => [entry.id, entry]));
  expect(sources.get('qa-14253')).toMatchObject({ kind: 'officialQa', url: expect.stringContaining('fid=14253') });
  expect(scenario.derivedFrom).toContain('qa-14253');
  expect(sources.get('confirm-before-set')).toMatchObject({ kind: 'application', derivedFrom: ['supplement-16516', 'supplement-21421'] });
  expect(sources.get(scenario.id)).toMatchObject({ context: { format: 'MD' }, isUnconfirmed: true, premises: route.branch.notes?.unresolved });
  for (const entry of saved.evidence) for (const id of entry.derivedFrom) expect(sources.has(id)).toBe(true);
  for (const id of [medius, beast, diactorus, academy, graflare, burnish, maecenas, litera, fineMelt, 22520, 22138]) {
    expect(sources.get(`card-${id}`)).toMatchObject({ kind: 'cardText', context: { format: 'OCG' },
      url: `https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=${id}` });
  }
  for (const { executable, historical } of saved.nodes) {
    expect(historical.judgment.evidenceIds).toContain(scenario.id);
    const ids = [...historical.judgment.evidenceIds,
      ...(executable.processing.mode === 'manual' ? executable.processing.evidenceIds : [])];
    for (const id of ids) expect(sources.has(id)).toBe(true);
    const refs = [...executable.versions.definitions, ...(executable.fieldEntryDefinitions ?? [])];
    for (const ref of refs) {
      const definition = getEffect(ref.konamiId, ref.effectKey, ref.revision);
      for (const id of [...definition.evidenceIds, ...definition.clauses.map(clause => clause.evidenceId)]) {
        expect(sources.get(id)?.url).toMatch(/^https:\/\/www\.db\.yugioh-card\.com\//);
      }
    }
  }
});

it('rejects changing only the memo 21 Set destination to face-up under the revised definition', () => {
  const archived = buildMediusBaselineRoute(getEffect(graflare, 'summon-and-set').revision);
  const replay = valueOf(replayBranch(valueOf(readArchive(archived)), archived.index.baseline, catalog));
  const previous = projectLanding(route, saved.index.baseline, catalog);
  expect(previous.manualNodeIds).toEqual(['node:resolve-link:set-spell']);
  expect(projectLanding(replay, archived.index.baseline, catalog)).toEqual({ ...previous, manualNodeIds: [] });
  const original = replay.path.find(node => node.id === 'node:resolve-link:set-spell')!;
  expect(original.versions.definitions[0].revision).toBe('8');
  expect(route.path.find(node => node.id === original.id)?.versions.definitions[0].revision).toBe('3');
  let parent = createInitialState(archived.openings[0]);
  for (const node of replay.path) {
    if (node.id === original.id) break;
    parent = valueOf(applyNode(parent, node, catalog, 'replay'));
  }
  const wrong = structuredClone(original);
  const set = wrong.clauses.find(row => row.clauseKey === 'set-spell-trap')!.operations[0];
  if (set.kind !== 'move' || set.to.zone !== 'spellTrap') throw new Error('Expected Set to spell/trap zone');
  set.to.face = 'up';
  expect(applyNode(parent, original, catalog).ok).toBe(true);
  expect(applyNode(parent, wrong, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-operation-invalid', clauseKey: 'set-spell-trap' } });
});

it('pins face-down destinations for both Set zones and preserves the previous definitions', () => {
  for (const [id, key, old] of [[graflare, 'summon-and-set', '3'], [22138, 'set-spell-trap', '2']] as const) {
    for (const [clauseKey, zone] of [['set-field', 'fieldSpell'], ['set-spell-trap', 'spellTrap']] as const) {
      const current = getEffect(id, key).clauses.find(row => row.key === clauseKey);
      expect(current).toMatchObject({ action: { kind: 'move', to: zone, destinationFace: 'down' } });
      const prior = getEffect(id, key, old).clauses.find(row => row.key === clauseKey);
      expect(prior).toMatchObject({ action: { kind: 'move', to: zone } });
      expect(prior).not.toHaveProperty('action.destinationFace');
    }
  }
});
