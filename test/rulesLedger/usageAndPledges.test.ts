import { expect, it } from 'vitest';
import { applyNode, getExpectedUsageTransitions, type EffectDefinition, type GameState,
  type InstanceId, type Player, type RestrictionDefinition, type Selector, type UsagePolicy } from '../../src/core';
import { commitMoveDraft, type DraftQuestion, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, definition, reference, select, selectorChoice, withEffects } from '../moves/draftScene';
import { activationDraft, directActivation, directNode, expectDirectRefusal, expectDraftRefusal,
  fieldMonster, prepareCard, resolution } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';
import { directResolution, field, grave, id, main, prepare, runDefinedSummon, summon } from './summonAuditScene';

const use: UsagePolicy = {
  key: 'first', scope: 'cardName', period: 'turn', limit: 1,
  reserveAt: 'activation', consumeOn: 'use',
};

function chooseEffect(effect: EffectDefinition) {
  return (question: DraftQuestion) => question.kind === 'effect'
    ? select(question.candidates.find(row => row.effect?.effectKey === effect.effectKey)!.id) : undefined;
}

function activationWithUsage(state: GameState, source: InstanceId, effect: EffectDefinition,
  actor: Player = 'self') {
  const result = directActivation(state, source, effect, actor);
  const { lifecycle } = result;
  if (lifecycle.kind !== 'activate') throw Error('Expected an activation');
  const transitions = getExpectedUsageTransitions(state, result,
    reference(effect), effect.usage[0], true, lifecycle.link.source, lifecycle.link);
  return { ...result, usageTransitions: transitions! };
}

function enterAndClose(route: RouteSession, source: InstanceId, effect: EffectDefinition) {
  const active = confirm(route, activationDraft(route, source, 'self', chooseEffect(effect)));
  const closed = confirm(active, inspectAction(active, resolution).draft);
  expect(replayAction(route, closed)).toEqual(closed.state);
  return closed;
}

function passAfterChain(route: RouteSession) {
  const state = valueOf(applyNode(route.state, directNode(route.state, {
    kind: 'pass', window: route.state.window!,
  }, 'opponent', undefined, 'node:usage-audit-pass'), route.catalog));
  return { ...route, state };
}

function useBoard(effects: EffectDefinition[], opponentCid = 90001) {
  const initial = withEffects(scene([90001, 90001, opponentCid, 90003, 90004], [90008, 90006]), ...effects);
  const [first, copy, opponent] = initial.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(prepareCard(initial, first, fieldMonster(0)),
    copy, fieldMonster(1)), opponent, fieldMonster(0, 'opponent'));
  return { ready, first, copy, opponent };
}

it('[B28] shares a named limit across copies with the same player but not across numbered effects or players', () => {
  const timing = { phases: ['main1'], opportunity: ['open', 'linkResponse'] } as const;
  const firstEffect = definition([], { timing, usage: [use] });
  const secondEffect = definition([], { effectKey: 'other-number', printedLabel: '②', timing,
    usage: [{ ...use, key: 'second' }] });
  const { ready, first, copy, opponent } = useBoard([firstEffect, secondEffect]);
  const active = confirm(ready, activationDraft(ready, first, 'self', chooseEffect(firstEffect)));
  const response = confirm(active, activationDraft(active, opponent, 'opponent', chooseEffect(firstEffect)));
  expect(replayAction(ready, response)).toEqual(response.state);
  expect(response.state.usages.map(row => [row.subject.player, row.consumed])).toEqual([
    ['self', 1], ['opponent', 1],
  ]);
  expectDraftRefusal(response, activationDraft(response, copy, 'self', chooseEffect(firstEffect)),
    'usage-limit-reached');
  expectDirectRefusal(response, activationWithUsage(response.state, copy, firstEffect), 'usage-limit-reached');
  const anotherNumber = confirm(response, activationDraft(response, copy, 'self', chooseEffect(secondEffect)));
  expect(replayAction(response, anotherNumber)).toEqual(anotherNumber.state);
  expect(anotherNumber.state.usages.map(row => [row.subject.player, row.subject.policyKey])).toEqual([
    ['self', 'first'], ['opponent', 'first'], ['self', 'second'],
  ]);
});

it('[B28.Copy] allows another occurrence to use its own limit and refuses a second use by the same one', () => {
  const effect = definition([], { usage: [{ ...use, scope: 'occurrence' }] });
  const { ready, first, copy } = useBoard([effect]);
  const closed = enterAndClose(ready, first, effect);
  const next = enterAndClose(closed, copy, effect);
  expect(next.state.usages.map(row => ({ subject: row.subject, count: row.consumed })))
    .toMatchObject([
      { subject: { scope: 'occurrence', occurrence: { instanceId: first } }, count: 1 },
      { subject: { scope: 'occurrence', occurrence: { instanceId: copy } }, count: 1 },
    ]);
  expectDraftRefusal(closed, activationDraft(closed, first), 'usage-limit-reached');
  const start = valueOf(applyNode(closed.state, next.nodes[closed.nodes.length].executable, closed.catalog));
  expectDirectRefusal({ ...closed, state: start }, activationWithUsage(start, first, effect),
    'usage-limit-reached');
});

it('[B28.Period] starts a new turn count and carries a Duel limit into the next turn', () => {
  for (const period of ['turn', 'duel'] as const) {
    const effect = definition([], { usage: [{ ...use, period }] });
    const { ready, first, copy } = useBoard([effect]);
    const closed = enterAndClose(ready, first, effect);
    expectDraftRefusal(closed, activationDraft(closed, copy), 'usage-limit-reached');
    // 次の自分のターンの準備盤面に、前の使用記録をそのまま引き継ぐ。
    const passed = passAfterChain(closed);
    const later = { ...passed, state: { ...passed.state, turn: 3 } };
    const before = structuredClone(later.state);
    const node = activationWithUsage(later.state, copy, effect);
    if (period === 'duel') {
      expectDraftRefusal(later, activationDraft(later, copy), 'usage-limit-reached');
      expectDirectRefusal(later, node, 'usage-limit-reached');
    } else {
      const activated = confirm(later, activationDraft(later, copy));
      expect(replayAction(later, activated)).toEqual(activated.state);
      expect(valueOf(applyNode(later.state, node, later.catalog)).usages).toEqual(activated.state.usages);
      expect(activated.state.usages.map(row => [row.turn, row.consumed])).toEqual([[1, 1], [3, 1]]);
    }
    expect(later.state).toEqual(before);
  }
});

it('[B28.BanishReset] resets an occurrence limit after a temporary banish and return in the same turn', () => {
  const useEffect = definition([], { usage: [{ ...use, scope: 'occurrence' }] });
  const selector: Selector = { zones: ['monster'], side: 'actor', konamiIds: [90001] };
  const suspend = definition([
    clause('banish', { kind: 'move', reason: 'banish', cause: 'effect', to: 'banished',
      selector, destinationFace: 'up' }, { phase: 'resolution' }),
    clause('return', { kind: 'move', reason: 'return', cause: 'effect', to: 'monster',
      selector: { ...selector, zones: ['banished'] }, destinationFace: 'up' }, { phase: 'resolution' }),
  ], { konamiId: 90006 });
  const initial = withEffects(scene([90001, 90006, 90002, 90003, 90004]), useEffect, suspend);
  const [source, other] = initial.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(initial, source, fieldMonster(0)), other, fieldMonster(1));
  const used = enterAndClose(ready, source, useEffect);
  expectDraftRefusal(used, activationDraft(used, source), 'usage-limit-reached');
  const open = passAfterChain(used);
  expectDirectRefusal(open, activationWithUsage(open.state, source, useEffect), 'usage-limit-reached');

  const announced = confirm(used, activationDraft(used, other));
  const returned = confirm(announced, inspectAction(announced, resolution, question => {
    if (question.kind === 'operand') return select(source);
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('attack');
  }).draft);
  expect(replayAction(used, returned)).toEqual(returned.state);
  const origin = ready.state.cards.find(card => card.instanceId === source)!.location;
  const current = returned.state.cards.find(card => card.instanceId === source)!.location;
  expect(current).toMatchObject({ zone: 'monster', slot: 0, face: 'up' });
  expect(current).not.toEqual(origin);
  expect(returned.state.turn).toBe(used.state.turn);
  const after = confirm(returned, activationDraft(returned, source));
  expect(replayAction(returned, after)).toEqual(after.state);
  expect(after.state.usages).toHaveLength(2);
});

it('[B29.ProspectivePledge] allows a resolution pledge after a conflicting summon and blocks the next one', () => {
  const selector: Selector = { zones: ['graveyard'], side: 'actor' };
  const revive = definition([clause('bring', { kind: 'summon', method: 'special', selector },
    { phase: 'resolution' })], { konamiId: 91001 });
  const restriction: RestrictionDefinition = {
    key: 'dark-only', starts: 'application', action: 'summon', duration: 'endOfTurn',
    methods: ['special'], forbidden: selector, exceptAny: [{ ...selector, attributes: { attribute: 'dark' } }],
  };
  const pledge = definition([clause('pledge', { kind: 'restrict', restriction }, { phase: 'resolution' })],
    { konamiId: 91002 });
  const prepared = prepare(
    { name: 'source', types: ['effect'], location: field('source', main(0)) },
    { name: 'pledge', types: ['effect'], location: field('pledge', main(1)) },
    { name: 'first', types: ['normal'], level: 4, location: grave },
    { name: 'second', types: ['normal'], level: 4, location: grave },
    { name: 'dark', types: ['normal'], level: 4, location: grave },
  );
  const ready = withEffects({ ...prepared, catalog: { ...prepared.catalog, cards: prepared.catalog.cards.map(card =>
    [91003, 91004, 91005].includes(card.konamiId) ? { ...card, attributes: {
      ...card.attributes, attribute: card.konamiId === 91005 ? 'dark' : 'light',
    } } : card) } }, revive, pledge);
  const firstActivation = confirm(ready, activationDraft(ready, id('source')));
  const first = summon(firstActivation, 'special', main(2), [], 'first');
  const earlier = confirm(firstActivation, runDefinedSummon(firstActivation, first).draft);
  expect(replayAction(ready, earlier)).toEqual(earlier.state);
  expect(valueOf(directResolution(firstActivation, first)).cards.find(card => card.instanceId === id('first'))?.location)
    .toEqual(first.to);
  expect(earlier.state.cards.find(card => card.instanceId === id('first'))?.location).toMatchObject(main(2));

  const announced = confirm(earlier, activationDraft(earlier, id('pledge')));
  expect(replayAction(earlier, announced)).toEqual(announced.state);
  expect(announced.state.restrictions).toEqual([]);
  const settled = confirm(announced, inspectAction(announced, resolution).draft);
  expect(replayAction(announced, settled)).toEqual(settled.state);
  expect(settled.state.turn).toBe(ready.state.turn);
  expect(settled.state.restrictions.map(item => item.definition)).toEqual([restriction]);

  const next = confirm(settled, activationDraft(settled, id('source')));
  const second = summon(next, 'special', main(3), [], 'second');
  const snapshot = structuredClone(next.state);
  expect(commitMoveDraft(next, runDefinedSummon(next, second).draft))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'restriction-violated' } });
  expect(directResolution(next, second))
    .toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
  expect(next.state).toEqual(snapshot);

  const dark = summon(next, 'special', main(3), [], 'dark');
  const allowed = confirm(next, runDefinedSummon(next, dark).draft);
  expect(replayAction(next, allowed)).toEqual(allowed.state);
  expect(valueOf(directResolution(next, dark)).cards.find(card => card.instanceId === id('dark'))?.location)
    .toEqual(dark.to);
  expect(allowed.state.cards.find(card => card.instanceId === id('dark'))?.location).toMatchObject(main(3));
});

for (const kind of ['negateActivation', 'negateEffect'] as const) {
  it(`[B28.Negation] counts use and successful activation separately after ${kind}`, () => {
    for (const consumeOn of ['use', 'successfulActivation'] as const) {
      const effect = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })],
        { usage: [{ ...use, consumeOn }] });
      const response = definition([clause('negate', { kind, link: 'respondedLink' }, { phase: 'resolution' })],
        { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
      const { ready: route, first, copy, opponent } = useBoard([effect, response], 90006);
      const active = confirm(route, activationDraft(route, first));
      const countered = confirm(active, activationDraft(active, opponent, 'opponent'));
      const half = confirm(countered, inspectAction(countered, resolution).draft);
      const closed = confirm(half, inspectAction(half, resolution).draft);
      expect(replayAction(route, closed)).toEqual(closed.state);
      const isSpent = consumeOn === 'use' || kind === 'negateEffect';
      expect(closed.state.usages.map(row => [row.consumed, row.reservations.length]))
        .toEqual([[Number(isSpent), 0]]);
      const open = passAfterChain(closed);
      if (isSpent) {
        expectDraftRefusal(closed, activationDraft(closed, copy), 'usage-limit-reached');
        expectDirectRefusal(open, activationWithUsage(open.state, copy, effect), 'usage-limit-reached');
      } else {
        const retry = confirm(closed, activationDraft(closed, copy));
        expect(replayAction(closed, retry)).toEqual(retry.state);
        expect(applyNode(open.state, activationWithUsage(open.state, copy, effect), open.catalog).ok).toBe(true);
      }
    }
  });
}

it('[B29.AfterResolution] distinguishes dependent and independent resolution pledges after a failed recovery', () => {
  const selector: Selector = { zones: ['graveyard'], side: 'actor', konamiIds: [90004] };
  const selfMonster: Selector = { zones: ['monster'], side: 'actor', konamiIds: [90006] };
  const pledge: RestrictionDefinition = { key: 'limit', starts: 'application', action: 'activate',
    duration: 'endOfTurn', forbidden: selfMonster };
  const effect = definition([
    clause('choose', { kind: 'choose' }, { choices: [{ ...selectorChoice('target', selector), kind: 'targets' }] }),
    clause('recover', { kind: 'move', reason: 'addToHand', cause: 'effect', to: 'hand', selector },
      { phase: 'resolution', subjectChoice: 'target' }),
    clause('pledge', { kind: 'restrict', restriction: pledge }, { phase: 'resolution' }),
    clause('dependent-pledge', { kind: 'restrict', restriction: { ...pledge, key: 'dependent' } },
      { phase: 'resolution', requiresApplied: 'recover' }),
  ]);
  const remove = definition([clause('banish', { kind: 'move', reason: 'banish', cause: 'effect',
    to: 'banished', destinationFace: 'up', selector: { ...selector, side: 'other' } }, { phase: 'resolution' })],
  { konamiId: 90006, effectKey: 'banish', timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const later = definition([], { konamiId: 90006, effectKey: 'later' });
  const start = withEffects(scene([90001, 90006, 90006, 90003, 90004]), effect, remove, later);
  const [source, responder, next, , target] = start.opening.hand.map(row => row.card.instanceId);
  const field = prepareCard(prepareCard(prepareCard(start, source, fieldMonster(0)), next, fieldMonster(1)),
    responder, fieldMonster(0, 'opponent'));
  const ready = prepareCard(field, target, { zone: 'graveyard', player: 'self' });
  const announced = confirm(ready, activationDraft(ready, source, 'self', question =>
    question.kind === 'targets' ? select(target) : undefined));
  expect(announced.state.restrictions).toEqual([]);
  const successful = confirm(announced, inspectAction(announced, resolution).draft);
  expect(replayAction(announced, successful)).toEqual(successful.state);
  expect(successful.state.restrictions.map(row => row.definition.key)).toEqual(['limit', 'dependent']);
  const chain = confirm(announced, activationDraft(announced, responder, 'opponent', chooseEffect(remove)));
  const half = confirm(chain, inspectAction(chain, resolution, question =>
    question.kind === 'operand' ? select(target) : undefined).draft);
  expect(half.state.restrictions).toEqual([]);
  expect(half.state.cards.find(card => card.instanceId === target)?.location.zone).toBe('banished');
  const closed = confirm(half, inspectAction(half, resolution, question =>
    question.kind === 'clauseStatus' && question.clauseKey === 'recover' ? select('fail') : undefined).draft);
  expect(replayAction(ready, closed)).toEqual(closed.state);
  expect(closed.nodes.at(-2)!.executable.clauses).toMatchObject([
    { clauseKey: 'recover', status: 'failed', operations: [] },
    { clauseKey: 'pledge', status: 'applied', operations: [{ kind: 'applyRestriction' }] },
    { clauseKey: 'dependent-pledge', status: 'skipped', operations: [] },
  ]);
  expect(closed.state.restrictions.map(row => row.definition)).toEqual([pledge]);
  expectDraftRefusal(closed, activationDraft(closed, next, 'self', chooseEffect(later)), 'restriction-violated');
  const open = passAfterChain(closed);
  expectDirectRefusal(open, directActivation(open.state, next, later), 'restriction-violated');
});

for (const kind of ['negateActivation', 'negateEffect'] as const) {
  it(`[B29.ResolutionNegation] does not start a resolution pledge after ${kind}`, () => {
    const pledge: RestrictionDefinition = { key: 'limit', starts: 'application', action: 'activate',
      duration: 'endOfTurn', forbidden: { zones: ['monster'], side: 'actor' } };
    const sourceEffect = definition([clause('pledge', { kind: 'restrict', restriction: pledge },
      { phase: 'resolution' })]);
    const response = definition([clause('negate', { kind, link: 'respondedLink' }, { phase: 'resolution' })],
      { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
    const { ready, first, copy, opponent } = useBoard([sourceEffect, response], 90006);
    const announced = confirm(ready, activationDraft(ready, first));
    const countered = confirm(announced, activationDraft(announced, opponent, 'opponent'));
    const half = confirm(countered, inspectAction(countered, resolution).draft);
    const settled = confirm(half, inspectAction(half, resolution).draft);
    expect(replayAction(ready, settled)).toEqual(settled.state);
    expect(settled.state.restrictions).toEqual([]);
    const followUp = confirm(settled, activationDraft(settled, copy));
    expect(replayAction(settled, followUp)).toEqual(followUp.state);

    const control = confirm(announced, inspectAction(announced, resolution).draft);
    expect(replayAction(announced, control)).toEqual(control.state);
    expect(control.state.restrictions.map(row => row.definition)).toEqual([pledge]);
    expectDraftRefusal(control, activationDraft(control, copy), 'restriction-violated');
    const open = passAfterChain(control);
    expectDirectRefusal(open, directActivation(open.state, copy, sourceEffect), 'restriction-violated');
  });
}
