import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { expectDirectRefusal, expectDraftRefusal, fieldSpellTrap, prepareCard } from '../rulesLedger/activationAuditScene';
import { confirm, inspectAction } from './chainScene';
import { clause, definition, hand, select, withEffects } from './draftScene';
import { play } from './routeChoices';
import { scene } from './scene';

function prepareScale() {
  const card = { konamiId: 90008, domain: 'pendulum' } as const;
  const scale = definition([clause('place', {
    kind: 'move', selector: { ...hand, relation: 'effectSource' },
    to: 'spellTrap', reason: 'place', cause: 'rule', destinationFace: 'up',
  })], { ...card, effectKey: 'scale', printedLabel: null });
  const effect = definition([], { ...card, effectKey: 'while-scale', conditions: [{
    kind: 'present', minimum: 1,
    selector: { side: 'actor', zones: ['spellTrap'], face: 'up', relation: 'effectSource' },
  }] });
  return withEffects(scene([90008, 90002, 90003, 90004, 90005]), scale, effect);
}

it.each([0, 4])('T3-S04–05 places a scale in slot %i only in Pendulum position', slot => {
  const route = prepareScale();
  const source = route.state.cards[0].instanceId;
  const request = { kind: 'activation', source } as const;
  const action = inspectAction(route, request, question => {
    if (question.kind === 'slot') return select('spellTrap/self/' + slot);
  });
  expect(action.questions.map(question => question.kind)).toEqual(['effect', 'slot']);
  expect(action.questions[1].candidates.map(row => row.id)).toEqual(['spellTrap/self/0', 'spellTrap/self/4']);
  const active = confirm(route, action.draft);
  const node = active.nodes[0].executable;
  const direct = applyNode(route.state, node, route.catalog, 'commit');
  expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(valueOf(direct)).toEqual(active.state);
  const placed = play(active, { kind: 'resolution' });
  expect(placed.state.cards[0].location).toMatchObject({
    zone: 'spellTrap', slot, position: 'pendulum', face: 'up',
  });

  const illegal = { request, answers: [action.draft.answers[0], select('spellTrap/self/2')] };
  expectDraftRefusal(route, illegal, 'draft-answer-invalid');
  const forged = structuredClone(node);
  const operation = forged.clauses[0].operations[0];
  if (operation.kind !== 'move' || operation.to.zone !== 'spellTrap') throw Error('Expected scale');
  operation.to.position = 'spellTrap';
  expectDirectRefusal(route, forged, 'pendulum-zone-required');
  operation.to.position = 'pendulum';
  operation.to.slot = 2;
  expectDirectRefusal(route, forged, 'field-slot-invalid');
});

it('T3-S04 shares both Pendulum slots with other Spells and Traps', () => {
  const route = prepareScale();
  const [scale, spell, trap] = route.state.cards;
  const right = prepareCard(route, spell.instanceId, fieldSpellTrap(0, 'down'));
  const request = { kind: 'activation', source: scale.instanceId } as const;
  const action = inspectAction(right, request);
  expect(action.questions.map(question => question.kind)).toEqual(['effect']);
  const active = confirm(right, action.draft);
  expect(active.state.cards[0].location).toMatchObject({ position: 'pendulum', slot: 4 });
  const blocked = prepareCard(right, trap.instanceId, fieldSpellTrap(4, 'down'));
  expectDraftRefusal(blocked, action.draft, 'draft-no-candidate');
  expectDirectRefusal(blocked, active.nodes[0].executable, 'field-slot-occupied');
});

it('T3-S06 refuses a Pendulum effect from an ordinary Spell & Trap position in the same slot', () => {
  const route = prepareScale();
  const source = route.state.cards[0].instanceId;
  const request = { kind: 'activation', source } as const;
  const placed = play(play(route, request, { effect: 'scale', slot: 0 }), { kind: 'resolution' });
  const active = play(placed, request, { effect: 'while-scale' });
  const [pass, activation] = active.nodes.slice(-2).map(row => row.executable);
  const state = valueOf(applyNode(placed.state, pass, placed.catalog, 'commit'));
  expect(applyNode(state, activation, placed.catalog, 'commit')).toMatchObject({
    ok: true, judgment: { status: '合法' },
  });
  const changed = structuredClone(state);
  const ordinary = changed.cards[0].location;
  const { lifecycle } = activation;
  if (ordinary.zone !== 'spellTrap' || lifecycle.kind !== 'activate') throw Error('Expected scale');
  ordinary.position = 'spellTrap';
  const link = { ...lifecycle.link, source: { instanceId: source, location: ordinary } };
  const forged = { ...activation, lifecycle: { ...lifecycle, link } };
  const session = { ...placed, state: changed };
  const action = inspectAction(session, request, question => {
    if (question.kind === 'effect') return select(question.candidates[1].id);
  });
  expectDraftRefusal(session, action.draft, 'pendulum-zone-required');
  expectDirectRefusal(session, forged, 'pendulum-zone-required');
});
