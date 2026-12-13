import { expect, it } from 'vitest';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { getEffect } from '../core/helpers/artmageScene';
import { graflare } from '../fixtures/routes/artmageScenario';
import { broadbull, catalog as zoodiacCatalog, effects } from '../fixtures/routes/zoodiacScenario';
import { reproduceMedius } from './reproduceMedius';
import { reproduceZoodiac } from './reproduceZoodiac';
import { forkBranch, projectLanding, readArchive, replayBranch, type RouteArchive } from '../../src/core';
import { getRouteArchive, recordLanding, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { compareRoute } from './routeComparator';
import evaluatorFour from './evaluatorFourActivations.json';

const intendedChanges: Record<string, string[]> = {
  'node:send': ['合法', 'binding-complete'],
  'node:medius': ['合法', 'binding-complete'],
  'node:beast-search': ['合法', 'binding-complete'],
  'node:grant': ['自動判定未対応', 'binding-unsupported'],
  'node:fusion': ['合法', 'binding-complete'],
  'node:set-spell': ['合法', 'binding-complete'],
  'node:search': ['合法', 'binding-complete'],
  'node:litera': ['合法', 'binding-complete'],
  'node:fine-melt': ['合法', 'binding-complete'],
  'node:declare-21421': ['合法', 'binding-complete'],
  'node:declare-21422': ['合法', 'binding-complete'],
  'node:declare-21420': ['合法', 'binding-complete'],
};

function checkRoute(fixture: RouteArchive, route: RouteSession, windows: number) {
  expect(route.opening).toEqual(fixture.openings[0]);
  const expected = valueOf(replayBranch(valueOf(readArchive(fixture)), fixture.index.baseline, route.catalog));
  const before: Record<string, string[]> = evaluatorFour;
  for (const [index, node] of expected.path.entries()) {
    if (node.lifecycle.kind !== 'activate') continue;
    const { status, finding } = route.nodes[index].historical.judgment;
    expect(before[node.id], node.id).toBeDefined();
    if (intendedChanges[node.id]) {
      expect(before[node.id], node.id).toEqual(['自動判定未対応', 'activation-not-evaluated']);
    }
    expect([status, finding.code], node.id).toEqual(intendedChanges[node.id] ?? before[node.id]);
  }
  const tip = fixture.nodes.find(row => row.executable.id === expected.branch.tip)!;
  const saved = valueOf(recordLanding(route));
  const compareLanding = compareRoute(route.opening, expected.path, route.nodes.map(row => row.executable), route.catalog);
  compareLanding(tip.historical.landing!, saved.nodes.at(-1)!.historical.landing!);
  const archive = valueOf(getRouteArchive(saved));
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  expect(read.diagnostics).toEqual([]);
  const baseline = archive.index.baseline;
  const replayed = valueOf(replayBranch(read, baseline, route.catalog));
  expect(replayed.state).toEqual(route.state);
  expect(projectLanding(replayed, baseline, route.catalog)).toEqual(saved.nodes.at(-1)!.historical.landing);
  expect(replayed.path.at(-1)?.lifecycle.kind).toBe('closeChain');
  let forked = 0;
  for (const node of replayed.path) {
    if (!('opens' in node.lifecycle)) continue;
    const fork = valueOf(forkBranch(read, baseline, { id: 'branch:probe', revision: '1' },
      { kind: 'window', nodeId: node.id, windowId: node.lifecycle.opens.id }, route.catalog));
    expect(fork.state.window).toEqual(node.lifecycle.opens);
    forked++;
  }
  expect(forked).toBe(windows);
}

it('reproduces the Zoodiac baseline through move drafts', () => {
  const search = zoodiacCatalog.cards.find(card => card.konamiId === broadbull)!.effects
    .find(effect => effect.effectKey === effects.search.effectKey)!;
  const fixture = buildZoodiacSuenRoute(search.revision);
  const route = reproduceZoodiac(fixture);
  expect(route.nodes).toHaveLength(19);
  checkRoute(fixture, route, 9);
});

it('reproduces the current Medius baseline through move drafts', () => {
  const fixture = buildMediusBaselineRoute(getEffect(graflare, 'summon-and-set').revision);
  const route = reproduceMedius(fixture);
  expect(route.nodes).toHaveLength(54);
  const summaries = ['node:burnish', 'node:resolve-link:burnish'].map(id =>
    route.nodes[fixture.nodes.findIndex(row => row.executable.id === id)]?.historical.summary);
  expect(summaries).toEqual(['アルトメギア・バーニッシュ－改変－を発動しました（①の効果）。',
    'アルトメギア・バーニッシュ－改変－の発動を処理しました（①の効果）。']);
  checkRoute(fixture, route, 23);
});
