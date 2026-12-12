import { expect, it } from 'vitest';
import { applyNode, type EffectDefinition, type InstanceId } from '../../src/core';
import type { RouteSession } from '../../src/moves';
import { activateEffect, catalog, getEffect } from '../core/helpers/artmageScene';
import { confirm, inspectAction, orderTriggers } from '../moves/chainScene';
import { clause, definition, reference, select, withEffects } from '../moves/draftScene';
import { instance, play } from '../moves/routeChoices';
import { activationDraft, directActivation, expectDirectRefusal, expectDraftRefusal, fieldMonster, fieldSpellTrap,
  normal, prepareCard, resolution, spellTrapActivation } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

function checkTrigger(before: RouteSession, action: ReturnType<typeof inspectAction>,
  source: InstanceId, effect: EffectDefinition, isEligible: boolean) {
  const { read } = action;
  if (read.kind !== 'complete') throw Error(JSON.stringify(read));
  const offered = read.optionalQuestion?.candidates.some(row => row.card?.instanceId === source
    && row.effect?.effectKey === effect.effectKey);
  expect(!!offered).toBe(isEligible);
  const route = isEligible ? orderTriggers(before, action, source) : confirm(before, action.draft);
  expect(replayAction(before, route)).toEqual(route.state);
  const draft = activationDraft(route, source, 'self', question => question.kind === 'effect'
    ? select(question.candidates.find(row => row.effect?.effectKey === effect.effectKey)!.id)
    : undefined);
  const current = route.state.cards.find(card => card.instanceId === source)!;
  const node = effect.usage.length
    ? activateEffect(route.state, current, reference(effect), 'trigger-event')
    : directActivation(route.state, source, effect);
  if (isEligible) {
    const active = confirm(route, draft);
    expect(active.nodes.at(-1)?.historical.judgment.status).toBe('合法');
    expect(applyNode(route.state, node, route.catalog)).toMatchObject({
      ok: true, judgment: { status: '合法' },
    });
  } else {
    expectDraftRefusal(route, draft, 'activation-condition-unmet');
    expectDirectRefusal(route, node, 'activation-condition-unmet');
  }
}

it('[B17.TriggerEvent] [C84.Filter.TriggerSummonEvent] [C86.21419.on-summon.r3] [C86.22138.set-spell-trap.r3] [C86.12749.on-normal-summon.r1] [C86.21419.on-summon.r3.condition:1] [C86.12749.on-normal-summon.r1.condition:1] [C86.22138.set-spell-trap.r3.condition:1] binds the trigger to the Normal Summoned copy, never another summon or Set', () => {
  const effect = definition([], { timing: { phases: ['main1'], opportunity: 'trigger' },
    conditions: [{ kind: 'summoned', methods: ['normal'],
      selector: { side: 'actor', zones: ['monster'], relation: 'effectSource' } }] });
  const route = withEffects(scene([90001, 90008, 90002, 90003, 90004]), effect);
  const [first, second] = route.opening.hand.map(row => row.card.instanceId);
  for (const [chosen, procedure] of [
    [first, 'normal'], [second, 'normal'], [second, 'monsterSet'],
  ] as const) {
    const before = chosen === first ? route : prepareCard(route, first, fieldMonster(1));
    const action = inspectAction(before, { ...normal, procedure }, question =>
      select(question.kind === 'source' ? chosen : 'monster/self/0'));
    checkTrigger(before, action, first, effect, chosen === first);
  }
});

it('[C86.21423.search-spell-trap.r2] [C86.21423.search-spell-trap.r2.condition:2] [C86.21423.search-spell-trap.r2.activation] accepts Beast sent from the hand but not the Deck', () => {
  const beast = 21423;
  for (const origin of ['hand', 'deck'] as const) {
    const initial = scene([90002, origin === 'hand' ? beast : 21419, 21421, 21420, 21422],
      origin === 'hand' ? [21469] : [beast, 21469]);
    const placement = spellTrapActivation(90002, 'hand', 'open');
    const spell = { ...placement, requiresSourceCleanup: true, clauses: [...placement.clauses,
      clause('send', { kind: 'move', reason: origin === 'hand' ? 'discard' : 'send',
        cause: 'effect', to: 'graveyard', selector: { side: 'actor', zones: [origin] } },
      { phase: 'resolution' })] };
    const prepared = withEffects(initial, spell);
    const route = { ...prepared, catalog: { ...prepared.catalog,
      evidence: [...prepared.catalog.evidence, ...catalog.evidence],
      cards: [...prepared.catalog.cards, ...catalog.cards] } };
    const source = instance(route, beast);
    const active = confirm(route, activationDraft(route, instance(route, 90002)));
    const action = inspectAction(active, resolution, question => {
      if (question.kind === 'searchName') return { kind: 'name', konamiId: beast };
      if (question.kind === 'operand') return select(source);
    });
    checkTrigger(active, action, source, getEffect(beast, 'search-spell-trap'), origin === 'hand');
  }
});

it('[C86.22520.recruit-from-deck-or-extra.r2] [C86.22520.recruit-from-deck-or-extra.r2.condition:2] [C86.22520.recruit-from-deck-or-extra.r2.condition:1] [C86.22520.recruit-from-deck-or-extra.r2.activation] requires Nerved to have just entered the face-up Extra Deck', () => {
  const nerved = 22520;
  for (const arrives of [true, false]) {
    const placement = spellTrapActivation(90003, 'spellTrap', 'response');
    const selector = { side: 'other', zones: ['monster'] } as const;
    const trap = { ...placement, requiresSourceCleanup: true, clauses: [...placement.clauses,
      clause('destroy', { kind: 'move', cause: 'effect', reason: 'destroy',
        to: 'graveyard', selector }, { phase: 'resolution' }),
      ...arrives ? [clause('pendulum', { kind: 'move', cause: 'effect', reason: 'destroy',
        to: 'extra', destinationFace: 'up', selector }, { phase: 'resolution' })] : []] };
    const base = withEffects(scene([nerved, 90001, 90003, 21421, 21422], [21423]), trap);
    const [source, other, response] = base.opening.hand.map(row => row.card.instanceId);
    const route = { ...base, state: { ...base.state, turn: 3 }, catalog: { ...base.catalog,
      evidence: [...base.catalog.evidence, ...catalog.evidence],
      cards: [...base.catalog.cards, ...catalog.cards] } };
    const prepared = prepareCard(prepareCard(route, response, fieldSpellTrap(0, 'down', 'opponent'), 2),
      source, arrives ? fieldMonster(1) : { zone: 'extra', player: 'self', face: 'up' });
    const summoned = play(prepared, normal, { source: other, slot: 0 });
    const active = confirm(summoned, activationDraft(summoned, response, 'opponent'));
    const action = inspectAction(active, resolution, question => question.kind === 'operand'
      ? select(question.clauseKey === 'destroy' ? other : source) : undefined);
    checkTrigger(active, action, source, getEffect(nerved, 'recruit-from-deck-or-extra'), arrives);
  }
});
