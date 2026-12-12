import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { commitMoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, burnish, graflare, litera, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { summonMaiden } from '../fixtures/trials/maiden';
import { activate, maiden, nervedo, openTrial, ordinary, resolution, vidrium } from '../fixtures/trials/trialBook';
import { fieldMonster, prepareCard } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';

function checkSet(active: RouteSession, field: boolean, candidate: number, invalid: number) {
  const zone = field ? 'fieldSpell' : 'spellTrap';
  const draft = (cid: number) => inspectAction(active, resolution, question => {
    if (question.kind === 'option') return select(field ? 'field' : 'spell-trap');
    if (question.kind === 'position') return select('attack');
    if (question.kind === 'slot') return select(question.candidates[0].id);
    if (question.kind === 'searchName') return { kind: 'name', konamiId: cid };
    if (question.kind === 'cards') return select(instance(active, cid));
  }).draft;
  const done = confirm(active, draft(candidate));
  const selected = instance(active, candidate);
  const [pass, resolved] = done.nodes.slice(active.nodes.length).map(row => row.executable);
  expect(resolved.processing.mode).toBe('automatic');
  expect(resolved.clauses.flatMap(row => row.operations).at(-1)?.kind).toBe('shuffle');
  for (const intent of ['commit', 'replay'] as const) {
    const state = replayAction(active, done, intent);
    expect(state).toEqual(done.state);
    expect(state.cards.find(card => card.instanceId === selected)?.location)
      .toMatchObject({ zone, face: 'down' });
  }

  const before = structuredClone(active.state);
  expect(commitMoveDraft(active, draft(invalid))).toMatchObject({ kind: 'refusal' });
  expect(active.state).toEqual(before);
  const passed = valueOf(applyNode(active.state, pass, active.catalog, 'commit'));
  const snapshot = structuredClone(passed);
  // 選択、公開、セットの全てで同じ個体を使い、種類と置き場所だけを食い違わせる。
  const wrong = JSON.parse(JSON.stringify(resolved, (_key, value) =>
    value === selected ? instance(active, invalid) : value));
  expect(applyNode(passed, wrong, active.catalog, 'commit')).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' },
  });
  expect(passed).toEqual(snapshot);
}

it('[C86.21421.summon-and-set.r4] [C86.21421.summon-and-set.r4.clause:select-set-zone] [C86.21421.summon-and-set.r4.clause:set-field] [C86.21421.summon-and-set.r4.clause:set-spell-trap] sets Burnish only in a Spell & Trap Zone after summoning Graflare', () => {
  const start = openTrial([graflare, litera], [beast, medius, maecenas]);
  const session = prepareCard(start.session, instance(start.session, litera), fieldMonster(0));
  const active = activate({ ...start, session }, graflare, 'summon-and-set');
  checkSet(active.session, true, academy, burnish);
  checkSet(active.session, false, burnish, academy);
});

it('[C86.22138.set-spell-trap.r3] [C86.22138.set-spell-trap.r3.clause:select-set-zone] [C86.22138.set-spell-trap.r3.clause:set-field] [C86.22138.set-spell-trap.r3.clause:set-spell-trap] sets Academy and Maecenas only in their respective zones after summoning Maiden', () => {
  const start = openTrial([vidrium, ordinary, nervedo], [medius, beast]);
  const active = summonMaiden(start, [maiden]);
  checkSet(active.session, true, academy, maecenas);
  checkSet(active.session, false, maecenas, academy);
});
