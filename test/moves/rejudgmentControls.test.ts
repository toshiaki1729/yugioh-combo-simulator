import { expect, it } from 'vitest';
import { readArchive, rejudgeBranch } from '../../src/core';
import {
  commitBareProcedure, getRouteArchive, recordLanding, type RouteSession,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { reproduceMedius } from './reproduceMedius';
import { reproduceZoodiac } from './reproduceZoodiac';
import { fillMonsters, findCards, monster, scene, spellTrap } from './scene';

function expectUnchanged(route: RouteSession) {
  const landed = valueOf(recordLanding(route));
  const archive = valueOf(readArchive(valueOf(getRouteArchive(landed))));
  const report = valueOf(rejudgeBranch(archive, archive.index.baseline, route.catalog));
  expect(report.blockedAt).toBeUndefined();
  expect(report.awaitingRecheck).toEqual([]);
  expect(report.changed).toHaveLength(0);
  expect(report.wordingOnly).toHaveLength(0);
}

it.each(['normal', 'monsterSet'] as const)('rejudges %s without a trigger unchanged', kind => {
  const start = scene();
  const card = start.opening.hand[0].card.instanceId;
  const answer = { kind, card, materials: [], destination: monster(0) };
  expectUnchanged(valueOf(commitBareProcedure(start, answer)));
});

it.each([['spell', 90002], ['trap', 90003]] as const)('rejudges %s set unchanged', (_, konamiId) => {
  const start = scene();
  const card = findCards(start, konamiId, 'hand')[0].instanceId;
  const answer = { kind: 'spellTrapSet', card, destination: spellTrap(0) } as const;
  expectUnchanged(valueOf(commitBareProcedure(start, answer)));
});

it.each([['synchro', 90102], ['xyz', 90103], ['link', 90101]] as const)(
  'rejudges %s and the preceding pass unchanged', (kind, konamiId) => {
    const start = scene();
    const materials = start.opening.remaining.main.map(card => card.instanceId);
    const ready = fillMonsters(start, materials);
    const card = findCards(ready, konamiId, 'extra')[0].instanceId;
    const destination = kind === 'link' ? { zone: 'extraMonster', slot: 1 } as const : monster(0);
    const answer = { kind, card, materials, destination, position: 'attack' } as const;
    expectUnchanged(valueOf(commitBareProcedure(ready, answer)));
  },
);

it('rejudges the recomposed Medius baseline unchanged', () => {
  expectUnchanged(reproduceMedius(buildMediusBaselineRoute()));
});

it('rejudges the recomposed Zoodiac baseline unchanged', () => {
  expectUnchanged(reproduceZoodiac(buildZoodiacSuenRoute()));
});
