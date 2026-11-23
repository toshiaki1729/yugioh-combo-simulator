import { beforeAll, expect, it } from 'vitest';
import {
  applyNode, checkCatalogReferences, createInitialState, getArchivedLanding, projectLanding, readArchive, replayBranch,
  type Branch, type ReplayedBranch, type RouteArchive,
} from '../../src/core';
import { unconfirmed } from '../fixtures/routes/evidence';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';
import { broadbull, catalog, effects, goal, historicalPremise, ogre, ogrePremise, ram, rat, suen, wildbow }
  from '../fixtures/routes/zoodiacScenario';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { valueOf } from './helpers/branchRoute';

let saved: RouteArchive;
let baseline: ReplayedBranch;
let sibling: ReplayedBranch;

beforeAll(() => {
  saved = JSON.parse(JSON.stringify(buildZoodiacSuenRoute()));
  const archive = valueOf(readArchive(saved));
  expect(archive.diagnostics).toEqual([]);
  [baseline, sibling] = saved.branches.map(branch => valueOf(replayBranch(archive, branch, catalog)));
});

function copies(route: ReplayedBranch, konamiId: number) {
  return route.state.cards.filter(card => card.identity.kind === 'known' && card.identity.konamiId === konamiId);
}

function archivedView(branch: Branch) {
  return saved.nodes.find(node => node.executable.id === branch.tip)!.historical;
}

it('binds both catalog files and the saved route to cited card and effect definitions', () => {
  expect(checkCatalogReferences(catalog, catalog)).toEqual([]);
  expect(checkCatalogReferences(saved, catalog)).toEqual([]);
  for (const id of [rat, ram, wildbow, broadbull, suen, ogre]) {
    const cards = catalog.cards.filter(card => card.konamiId === id);
    expect(cards).toHaveLength(1);
    expect(saved.evidence).toContainEqual(expect.objectContaining({ id: `card-${id}`,
      url: `https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=${id}` }));
  }
  const unsupported = [];
  for (const ref of Object.values(effects)) {
    const definition = catalog.cards.find(card => card.konamiId === ref.konamiId)!.effects
      .find(effect => effect.effectKey === ref.effectKey && effect.revision === ref.revision)!;
    expect(definition).toMatchObject(ref);
    expect(definition.evidenceIds).toContain(`card-${ref.konamiId}`);
    for (const clause of definition.clauses) {
      expect(saved.evidence).toContainEqual(expect.objectContaining({ id: clause.evidenceId,
        url: expect.stringContaining('https://www.db.yugioh-card.com/') }));
      if (clause.capability === 'unsupported') unsupported.push([ref.effectKey, clause.key]);
    }
  }
  expect(unsupported).toEqual([['granted-summon', 'verify-material-grant']]);
});

it('shares one specified historical MD opening with four reserved cards and flags MD reproduction', () => {
  expect(saved.openings).toHaveLength(1);
  const [opening] = saved.openings;
  expect(opening.method).toBe('specified');
  expect(saved.decks[0].context).toEqual({ format: 'MD' });
  expect(saved.decks[0].entries.main).toContainEqual({ konamiId: rat, copies: 3, certainty: 'exact' });
  expect(saved.decks[0].entries.extra).toContainEqual({ konamiId: broadbull, copies: 1, certainty: 'exact' });
  const reserved = opening.hand.filter(slot => slot.use === 'reserved').map(slot => slot.card.instanceId);
  expect(reserved).toHaveLength(4);
  expect(opening.hand[0]).toMatchObject({ use: 'available', card: { identity: { kind: 'known', konamiId: rat } } });
  expect(saved.evidence).toContainEqual(expect.objectContaining({ id: 'zoodiac-glossary-md',
    kind: 'application', isUnconfirmed: true, premises: [historicalPremise, unconfirmed] }));
  for (const route of [baseline, sibling]) {
    expect(route.branch.openingId).toBe(opening.id);
    const landing = projectLanding(route, saved.index.baseline, catalog);
    expect(landing.cards.filter(card => card.use === 'reserved' && card.location.zone === 'hand')
      .map(card => card.instanceId)).toEqual(reserved);
    expect(landing.unresolved).toContain(unconfirmed);
    expect(getArchivedLanding(archivedView(route.branch), route.branch)).toEqual(landing);
  }
});

it('replays the eight T01 Zoodiac excerpt nodes with the combined catalog', () => {
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(zoodiacArchive))));
  const route = valueOf(replayBranch(archive, archive.index.baseline, catalog));
  expect(route.path).toHaveLength(8);
  expect(route.state.manualNodeIds).toEqual(['node:granted']);
  expect(copies(route, rat).map(card => card.location.zone).sort()).toEqual(['deck', 'graveyard', 'monster']);
});

it.each([
  ['node:resolve-search', 'reveal'],
  ['node:resolve-send', 'shuffle'],
  ['node:resolve-grant', 'shuffle'],
  ['node:resolve-search', 'shuffle'],
] as const)('rejects the wrong player in %s at the %s clause on commit', (nodeId, clauseKey) => {
  const index = baseline.path.findIndex(node => node.id === nodeId);
  const node = baseline.path[index];
  const state = baseline.path.slice(0, index).reduce((board, step) =>
    valueOf(applyNode(board, step, catalog)), createInitialState(saved.openings[0]));
  // 相手のデッキ枚数を確定させ、枚数不明による失敗と区別する。
  state.players.opponent.remainingDeckCount = 0;
  const clauses = node.clauses.map(clause => {
    if (clause.clauseKey !== clauseKey) return clause;
    const operations = clause.operations.map(op => {
      if (op.kind === 'shuffle') return { ...op, player: 'opponent' } as const;
      if (op.kind === 'reveal') return { ...op, toPlayer: 'self' } as const;
      return op;
    });
    return { ...clause, operations };
  });
  const result = applyNode(state, { ...node, clauses }, catalog, 'commit');
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid', nodeId, clauseKey } });
});

it('rejects replay of the granted activation while the Wildbow summon window is still open', () => {
  const edited = structuredClone(saved);
  const passId = 'node:pass-wildbow';
  const pass = edited.nodes.find(node => node.executable.id === passId)!.executable;
  const grant = edited.nodes.find(node => node.executable.id === 'node:grant')!.executable;
  if (pass.lifecycle.kind !== 'pass' || grant.lifecycle.kind !== 'activate') throw new Error('Unexpected lifecycle');
  edited.nodes = edited.nodes.filter(node => node.executable.id !== passId);
  edited.index.nodeIds = edited.index.nodeIds.filter(id => id !== passId);
  grant.parentId = pass.parentId;
  grant.lifecycle.respondsTo = pass.lifecycle.window;

  const archive = valueOf(readArchive(edited));
  expect(archive.diagnostics).toEqual([]);
  const result = replayBranch(archive, baseline.branch, catalog);
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid', nodeId: grant.id } });
});

it('commits the granted activation once, detaches A as cost, then summons B at resolution', () => {
  const [grant] = baseline.path.filter(node => node.processing.mode === 'manual');
  const [ratA, ratB] = copies(baseline, rat);
  const [bow] = copies(baseline, wildbow);
  const host = { instanceId: bow.instanceId, occurrenceId: 'occurrence:wildbow' };
  expect(grant).toMatchObject({ lifecycle: { kind: 'activate', link: {
    source: { instanceId: bow.instanceId }, grantSource: { instanceId: ratA.instanceId, location: { zone: 'material', host } },
    effect: effects.grant } }, processing: { committedAt: grant.id, evidenceIds: ['qa-20082'],
    manualClauses: [{ effect: effects.grant, clauseKey: 'verify-material-grant', phase: 'activation' }] },
    clauses: [{ clauseKey: 'verify-material-grant' },
      { clauseKey: 'detach-cost', phase: 'activation', operations: [{ kind: 'detach', material: ratA.instanceId, host }] }] });
  expect(baseline.path.filter(node => node.processing.mode === 'manual')).toHaveLength(1);
  const resolution = baseline.path.find(node => node.id === 'node:resolve-grant')!;
  expect(resolution.clauses).toContainEqual(expect.objectContaining({ clauseKey: 'summon-from-deck', phase: 'resolution',
    operations: [expect.objectContaining({ kind: 'summon', method: 'special',
      card: { instanceId: ratB.instanceId, location: { zone: 'deck', player: 'self' } } })] }));
  expect(saved.nodes.find(node => node.executable.id === grant.id)?.historical.labels).toEqual(['手動処理']);
  expect(saved.evidence).toContainEqual(expect.objectContaining({ id: 'qa-20082', kind: 'officialQa',
    url: 'https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=20082&request_locale=ja' }));
});

it('continues to Suen in hand with two distinct spent rats, one in deck and an unreached goal', () => {
  const rats = copies(baseline, rat);
  expect(new Set(rats.map(card => card.instanceId)).size).toBe(3);
  expect(rats.map(card => card.location.zone)).toEqual(['graveyard', 'graveyard', 'deck']);
  const [ratA, ratB] = rats;
  expect(ratA.instanceId).toBe(saved.openings[0].hand[0].card.instanceId);
  const [bull] = copies(baseline, broadbull);
  const cost = baseline.path.find(node => node.id === 'node:search')!;
  expect(cost).toMatchObject({ processing: { mode: 'automatic' }, lifecycle: { link: {
    effect: effects.search, source: { instanceId: bull.instanceId } } },
    clauses: [{ phase: 'activation', operations: [{ kind: 'detach', material: ratB.instanceId,
      host: { instanceId: bull.instanceId } }] }] });
  const landing = projectLanding(baseline, saved.index.baseline, catalog);
  expect(landing.cards.filter(card => card.location.zone === 'graveyard' && card.displayName === '十二獣モルモラット')
    .map(card => card.instanceId)).toEqual([ratA.instanceId, ratB.instanceId]);
  expect(landing.manualNodeIds).toEqual(['node:grant']);
  expect(archivedView(baseline.branch).labels).toEqual(['手動処理を含む']);
  expect(landing.cards.filter(card => card.location.zone === 'monster').map(card => card.displayName).sort())
    .toEqual(['十二獣ブルホーン', '十二獣ワイルドボウ']);
  expect(landing.cards.filter(card => card.location.zone === 'material')).toEqual([]);
  expect(landing.cards.filter(card => card.use === 'available')).toMatchObject([
    { displayName: '絢嵐たるスエン', location: { zone: 'hand' } }]);
  expect(copies(baseline, suen)[0].knownTo).toContain('opponent');
  expect(copies(baseline, ram)[0].location.zone).toBe('graveyard');
  expect(copies(baseline, ogre)).toHaveLength(0);
  expect(landing.goal).toEqual(goal);
  expect(landing.goal?.result).toBe('unreached');
});

it('forks Ogre at link one, destroys A, still sends Ram and rejects the planned overlay', () => {
  expect(sibling.branch.fork).toEqual({ kind: 'window', nodeId: 'node:send', windowId: 'window:send' });
  expect(sibling.path.slice(0, 2)).toEqual(baseline.path.slice(0, 2));
  const ogreNode = sibling.path[2];
  expect(ogreNode).toMatchObject({ lifecycle: { kind: 'activate', link: { number: 2, effect: effects.ogre },
    respondsTo: { id: 'window:send', linkId: 'link:send' } },
    premises: [{ kind: 'introduce', assumptions: [ogrePremise], cards: [{ owner: 'opponent' }] }] });
  const resolutions = sibling.path.flatMap(node => node.lifecycle.kind === 'resolve' ? [node.lifecycle.linkId] : []);
  expect(resolutions).toEqual(['link:ogre', 'link:send']);
  expect(copies(sibling, rat).map(card => card.location.zone)).toEqual(['graveyard', 'deck', 'deck']);
  expect(copies(sibling, ram)[0].location.zone).toBe('graveyard');
  expect(copies(sibling, ogre)[0].location).toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(copies(sibling, wildbow)[0].location.zone).toBe('extra');
  expect(copies(sibling, broadbull)[0].location.zone).toBe('extra');
  expect(copies(sibling, suen)[0].location.zone).toBe('deck');
  expect(sibling.state.usages.map(usage => usage.subject.policyKey)).toEqual(['quick-response']);
  const landing = projectLanding(sibling, saved.index.baseline, catalog);
  expect(landing.interruptionDetails).toEqual([]);
  expect(landing.unresolved).toContain('この着地点に残る妨害は未確認です。');
  expect(landing.manualNodeIds).toEqual([]);
  expect(sibling.state.manualNodeIds).toEqual([]);
  for (const node of sibling.path) {
    expect(saved.nodes.find(record => record.executable.id === node.id)!.historical.labels).toEqual([]);
  }
  const overlay = baseline.path.find(node => node.id === 'node:wildbow')!;
  const attempt = applyNode(sibling.state, { ...overlay, parentId: sibling.branch.tip }, catalog, 'commit');
  expect(attempt).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch', clauseKey: 'xyz-summon' } });
});
