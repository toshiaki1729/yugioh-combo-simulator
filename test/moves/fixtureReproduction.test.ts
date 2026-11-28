import { expect, it } from 'vitest';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { getEffect } from '../core/helpers/artmageScene';
import { graflare } from '../fixtures/routes/artmageScenario';
import { reproduceMedius } from './reproduceMedius';
import { reproduceZoodiac } from './reproduceZoodiac';
import { forkBranch, projectLanding, readArchive, replayBranch, type RouteArchive } from '../../src/core';
import { getRouteArchive, recordLanding, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { compareRoute } from './routeComparator';

function checkRoute(fixture: RouteArchive, route: RouteSession, windows: number) {
  expect(route.opening).toEqual(fixture.openings[0]);
  const expected = valueOf(replayBranch(valueOf(readArchive(fixture)), fixture.index.baseline, route.catalog));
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
  const fixture = buildZoodiacSuenRoute();
  const route = reproduceZoodiac(fixture);
  expect(route.nodes).toHaveLength(19);
  checkRoute(fixture, route, 9);
});

it('reproduces the current Medius baseline through move drafts', () => {
  const fixture = buildMediusBaselineRoute(getEffect(graflare, 'summon-and-set').revision);
  const route = reproduceMedius(fixture);
  expect(route.nodes).toHaveLength(54);
  checkRoute(fixture, route, 23);
});
