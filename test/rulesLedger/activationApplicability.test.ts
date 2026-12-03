import { expect, it } from 'vitest';
import { applyNode, queryDeckPresence, queryResponseEligibility, startOpening, type DeckVersion,
  type RestrictionDefinition, type Selector } from '../../src/core';
import { startRouteSession, type DraftQuestion } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, reference, select, selectorChoice, withEffects }
  from '../moves/draftScene';
import { activationDraft, directActivation, expectDirectRefusal, expectDraftRefusal, fieldMonster,
  prepareCard, resolution, spellTrapActivation }
  from './activationAuditScene';
import { destroy, drawOne, findInDeck, namedDeckCard, namedSearchScene, opposingMonsters,
  prepareIgnition, runActivation }
  from './activationApplicabilityScene';
import { replayAction, scene } from './basicAuditScene';

const namedSearch = definition([findInDeck(namedDeckCard)], {
  conditions: [{ kind: 'present', minimum: 1, selector: namedDeckCard }],
});

it('[P21.DeckKnown] checks the current named contents of a fully registered deck', () => {
  const { ready, source } = namedSearchScene([90006, 90008]);
  const route = withEffects(ready, namedSearch);
  const lastCopy = route.state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === 90006)!;
  const available = runActivation(route, source, namedSearch);
  expect(available.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(available.composed).toMatchObject({ kind: 'complete' });

  const afterRemoval = prepareCard(route, lastCopy.instanceId, { zone: 'graveyard', player: 'self' });
  const state = { ...afterRemoval.state, players: { ...afterRemoval.state.players,
    self: { ...afterRemoval.state.players.self, remainingDeckCount: 1 } } };
  const blocked = runActivation({ ...afterRemoval, state }, source, namedSearch);
  expect(blocked.direct).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'activation-condition-unmet' } });
  expect(blocked.composed).toMatchObject({ kind: 'refusal', diagnostic: {
    code: 'activation-condition-unmet', status: '条件を満たさない' } });
  expect(state).toEqual(blocked.before);
});

it('[P21.DeckPartial] distinguishes a guaranteed copy, an unknown slot and proven absence', () => {
  const cases = [
    { remaining: [90006], certainty: 'minimum', expected: 'present' },
    { remaining: [], certainty: 'minimum', expected: 'undetermined' },
    { remaining: [], certainty: 'exact', expected: 'absent' },
  ] as const;
  for (const { remaining, certainty, expected } of cases) {
    const { ready, source } = namedSearchScene([...remaining], certainty);
    const route = withEffects(ready, namedSearch);
    expect(queryDeckPresence(route.state, 90006, route.catalog, 'self', 'self').presence).toBe(expected);
    const { before, direct, composed } = runActivation(route, source, namedSearch);
    if (expected === 'absent') {
      expect(direct).toMatchObject({ ok: false, status: '条件を満たさない',
        diagnostic: { code: 'activation-condition-unmet' } });
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic: {
        code: 'activation-condition-unmet', status: '条件を満たさない' } });
    } else {
      const judgment = expected === 'present' ? { status: '合法' } : {
        status: '情報不足', finding: { code: 'deck-presence-unknown' },
      };
      expect(direct).toMatchObject({ ok: true, judgment });
      expect(composed).toMatchObject({ kind: 'complete', session: { nodes: [
        { historical: { judgment } },
      ] } });
    }
    expect(route.state).toEqual(before);
  }
});

it('[P22] binds exactly one eligible target before the response window', () => {
  const target = { ...selectorChoice('target', opposingMonsters), kind: 'targets' as const };
  const destroyOne = { ...destroy('destroy', opposingMonsters), subjectChoice: 'target' };
  const { ready, source, effect } = prepareIgnition([
    clause('select', { kind: 'choose' }, { choices: [target] }), destroyOne,
  ]);
  const [, first, second] = ready.opening.hand.map(entry => entry.card.instanceId);
  const route = prepareCard(prepareCard(ready, first, fieldMonster(0, 'opponent')),
    second, fieldMonster(1, 'opponent'));
  const choose = (...cards: (typeof first)[]) => runActivation(route, source, effect, question =>
    question.kind === 'targets' ? select(...cards) : undefined, [{
    clauseKey: 'select', phase: 'activation', status: 'applied', operations: [],
    choices: [{ kind: 'targets', choiceKey: 'target', cards }],
  }]);
  for (const candidate of [first, second]) {
    const allowed = choose(candidate);
    const linked = { window: { kind: 'link' }, chain: {
      links: [{ activationChoices: [{
        choices: [{ kind: 'targets', cards: [candidate] }],
        targetLocations: [{ instanceId: candidate }],
      }] }],
    } };
    expect(allowed.direct).toMatchObject({ ok: true, value: linked });
    expect(allowed.composed).toMatchObject({ kind: 'complete', session: { state: linked } });
  }
  for (const cards of [[], [first, second]]) {
    const denied = choose(...cards);
    expect(denied.direct).toMatchObject({ ok: false, diagnostic: { code: 'clause-quantity-invalid' } });
    expect(denied.composed).toMatchObject({ kind: 'refusal',
      diagnostic: { code: 'draft-answer-invalid', clauseKey: 'select' } });
    expect(route.state).toEqual(denied.before);
  }

  const denied = choose(source);
  expect(denied.direct).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
  expect(denied.composed).toMatchObject({ kind: 'refusal', diagnostic: { code: 'selector-mismatch' } });
  expect(route.state).toEqual(denied.before);
});

it('[P22.PostCostTarget] can bind the card banished as payment when a target already existed', () => {
  const hand: Selector = { side: 'actor', zones: ['hand'], konamiIds: [90006] };
  const banished: Selector = { side: 'actor', zones: ['banished'], face: 'up',
    attributes: { kinds: ['monster'] } };
  const { ready, source, effect } = prepareIgnition([
    clause('payment', { kind: 'move', selector: hand, to: 'banished', reason: 'banish',
      cause: 'cost', destinationFace: 'up' }),
    clause('select', { kind: 'choose' }, { choices: [{
      ...selectorChoice('target', banished), kind: 'targets',
    }] }),
    clause('summon', { kind: 'summon', selector: banished, method: 'special' },
      { phase: 'resolution', subjectChoice: 'target' }),
  ], { conditions: [{ kind: 'present', minimum: 1, selector: banished }] });
  const [, payment, existing] = ready.opening.hand.map(entry => entry.card.instanceId);
  const route = prepareCard(ready, existing, { zone: 'banished', player: 'self', face: 'up' });
  const entry = at(route.state.cards.find(card => card.instanceId === payment)!);
  const destination = { zone: 'banished', player: 'self', face: 'up' } as const;
  const tryActivation = (state: typeof route) => runActivation(state, source, effect, question => {
    if (question.kind === 'operand' || question.kind === 'targets') return select(payment);
  }, [{
    clauseKey: 'payment', phase: 'activation', status: 'applied', choices: [],
    operations: [{ kind: 'move', card: entry, to: destination, reason: 'banish', cause: 'cost' }],
  }, {
    clauseKey: 'select', phase: 'activation', status: 'applied', operations: [],
    choices: [{ kind: 'targets', choiceKey: 'target', cards: [payment] }],
  }]);
  const allowed = tryActivation(route);
  const recorded = { links: [{ activationChoices: [{
    clauseKey: 'select', targetLocations: [{ instanceId: payment, location: destination }],
  }] }] };
  expect(allowed.direct).toMatchObject({ ok: true, value: { chain: recorded } });
  expect(allowed.composed).toMatchObject({ kind: 'complete', session: { state: { chain: recorded } } });

  const denied = tryActivation(ready);
  const diagnostic = { code: 'activation-condition-unmet' };
  expect(denied.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
  expect(denied.composed).toMatchObject({ kind: 'refusal', diagnostic });
  expect(ready.state).toEqual(denied.before);
});

it('[P25] distinguishes a ban on activation from an effect negated on resolution', () => {
  const { ready, source, effect } = prepareIgnition([drawOne]);
  const location = ready.state.cards.find(card => card.instanceId === source)!.location;
  if (location.zone !== 'monster') throw Error('Expected a field occurrence');
  const occurrence = { instanceId: source, occurrenceId: location.occurrenceId };
  const restriction: RestrictionDefinition = {
    key: 'lock', action: 'activate', forbidden: { side: 'actor', zones: ['monster'] },
    starts: 'application',
    duration: 'endOfTurn',
  };
  const locked = { ...ready, state: { ...ready.state, restrictions: [{
    id: 'restriction:lock', definition: restriction, player: 'self' as const,
    source: { instanceId: source, location }, startsAt: 'node:lock' as const,
  }] } };
  const denied = runActivation(locked, source, effect);
  expect(denied.composed).toMatchObject({ kind: 'refusal', diagnostic: { code: 'restriction-violated' } });
  expect(denied.direct).toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
  expect(locked.state).toEqual(denied.before);

  const negated = { ...ready, state: { ...ready.state, negatedEffects: [{
    occurrence, duration: 'endOfTurn' as const, turn: ready.state.turn,
  }] } };
  const accepted = runActivation(negated, source, effect);
  expect(accepted.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(accepted.composed.kind).toBe('complete');
  if (accepted.composed.kind !== 'complete') throw Error('Expected activation');
  const active = accepted.composed.session;
  const closed = confirm(active, inspectAction(active, resolution).draft);
  expect(replayAction(active, closed)).toEqual(closed.state);
  const [pass, resolve] = closed.nodes.slice(active.nodes.length).map(row => row.executable);
  expect(resolve.clauses[0]).toMatchObject({ status: 'skipped', operations: [] });
  expect(closed.state.players.self.remainingDeckCount).toBe(1);
  const passed = valueOf(applyNode(active.state, pass, active.catalog));
  const skipped = applyNode(passed, resolve, active.catalog);
  expect(skipped).toMatchObject({ ok: true, resolution: 'instanceNegated' });
  const unnegated = confirm(ready, inspectAction(ready, { kind: 'activation', source }).draft);
  const normal = confirm(unnegated, inspectAction(unnegated, resolution, question =>
    question.kind === 'drawMode' ? select('unknown') : undefined).draft);
  expect(replayAction(unnegated, normal)).toEqual(normal.state);
  expect(normal.state.players.self.remainingDeckCount).toBe(0);
});

it('[P21.DeckUnregistered] keeps a response undecidable when its actor’s deck was never recorded', () => {
  const base = prepareIgnition([drawOne]);
  const response = definition([findInDeck(namedDeckCard)], {
    konamiId: 90007, timing: { phases: ['main1'], opportunity: 'linkResponse' },
    conditions: [{ kind: 'present', minimum: 1, selector: namedDeckCard }],
  });
  const source = base.ready.opening.hand[2].card.instanceId;
  const route = withEffects(prepareCard(base.ready, source, fieldMonster(0, 'opponent')),
    base.effect, response);
  const opened = confirm(route, activationDraft(route, base.source));
  const window = opened.state.window!;
  const answer = queryResponseEligibility(opened.state, window, reference(response), opened.catalog,
    { player: 'opponent' });
  expect(answer).toMatchObject({ kind: 'undecidable', code: 'deck-presence-unknown' });
  expect(answer.missingFacts).toContainEqual(expect.objectContaining({ code: 'deck-presence-unknown' }));

  const active = confirm(opened, activationDraft(opened, source, 'opponent'));
  expect(active.nodes.at(-1)?.historical.judgment).toMatchObject({ status: '情報不足',
    finding: { code: 'deck-presence-unknown' } });
  expect(replayAction(opened, active)).toEqual(active.state);
});

it('[P26] resolves against the target’s current location while preserving the legal activation', () => {
  const chooseTarget = (selector: Selector) => clause('target', { kind: 'choose' }, {
    choices: [{ ...selectorChoice('chosen', selector), kind: 'targets' }],
  });
  const own = { side: 'actor', zones: ['monster'] } as const;
  const { ready, source, effect } = prepareIgnition([chooseTarget(opposingMonsters), {
    ...destroy('destroy', opposingMonsters), subjectChoice: 'chosen',
  }]);
  const response = definition([chooseTarget(own), {
    ...destroy('destroy', own), subjectChoice: 'chosen',
  }], { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const target = ready.opening.hand[1].card.instanceId;
  const route = prepareCard(withEffects(ready, effect, response), target, fieldMonster(0, 'opponent'));
  const choose = (question: DraftQuestion) =>
    question.kind === 'targets' ? select(target) : undefined;
  const first = confirm(route, activationDraft(route, source, 'self', choose));
  expect(replayAction(route, first)).toEqual(first.state);
  expect(first.nodes.at(-1)?.historical.judgment.status).toBe('合法');
  const control = confirm(first, inspectAction(first, resolution).draft);
  expect(replayAction(first, control)).toEqual(control.state);
  const regularResolution = control.nodes.find(row => row.executable.lifecycle.kind === 'resolve')!.executable;
  expect(regularResolution.clauses).toMatchObject([{ status: 'applied', operations: [{
    kind: 'move', reason: 'destroy', card: { instanceId: target },
  }] }]);

  const second = confirm(first, activationDraft(first, target, 'opponent', choose));
  const half = confirm(second, inspectAction(second, resolution).draft);
  expect(replayAction(first, half)).toEqual(half.state);
  expect(half.state.cards.find(card => card.instanceId === target)?.location.zone).toBe('graveyard');
  const closed = confirm(half, inspectAction(half, resolution, question =>
    question.kind === 'clauseStatus' ? select('fail') : undefined).draft);
  expect(replayAction(half, closed)).toEqual(closed.state);
  const [finalResolution] = closed.nodes.slice(half.nodes.length).map(row => row.executable);
  expect(finalResolution.clauses).toMatchObject([{ status: 'failed', operations: [] }]);
  expect(closed.nodes[0]).toEqual(first.nodes[0]);
  expectDirectRefusal(half, { ...finalResolution, clauses: regularResolution.clauses },
    'instance-not-in-origin');
});

it('[P26.FutureCardActivation] activates the card without a later effect’s Extra Deck candidate', () => {
  const activate = spellTrapActivation(90002, 'hand', 'open');
  const future = definition([clause('reveal', { kind: 'reveal', selector: {
    side: 'actor', zones: ['extra'], attributes: { monsterTypes: ['fusion'] },
  }, recipient: 'other' }, { phase: 'resolution' })], {
    konamiId: 90002, effectKey: 'later-effect', domain: 'spellTrap',
    timing: { phases: ['standby'], opportunity: 'trigger' },
  });
  const hand = [90001, 90006, 90002, 90003, 90004];
  const base = scene(hand, []);
  const spell = { ...base.getCard(90002)!, property: 'continuous' as const };
  const catalog = { ...base.catalog, cards: base.catalog.cards.map(card => {
    if (card.konamiId === spell.konamiId) return { ...card, property: spell.property };
    if (card.konamiId === 90102) {
      return { ...card, attributes: { ...card.attributes, monsterTypes: ['fusion'] } };
    }
    return card;
  }) };
  for (const copies of [0, 1]) {
    const deck: DeckVersion = { ...base.deck, registration: 'full', entries: {
      main: hand.map(konamiId => ({ konamiId, copies: 1 })), side: [],
      extra: copies === 0 ? [] : [{ konamiId: 90102, copies }] } };
    const opening = valueOf(startOpening(deck, { method: 'specified', id: 'opening',
      hand: hand.map(konamiId => ({ card: { kind: 'card', konamiId }, use: 'available' })) })).opening;
    const initial = valueOf(startRouteSession(deck, opening, catalog,
      konamiId => konamiId === spell.konamiId ? spell : base.getCard(konamiId)));
    const route = withEffects(initial, activate, future);
    const source = opening.hand[2].card.instanceId;
    const active = confirm(route, activationDraft(route, source, 'self', question =>
      question.kind === 'effect'
        ? select(question.candidates.find(row => row.effect?.effectKey === activate.effectKey)!.id)
        : undefined));
    expect(replayAction(route, active)).toEqual(active.state);
    expect(active.nodes.at(-1)?.historical.judgment.status).toBe('合法');
    expect(active.state.chain?.links[0].link.effect.effectKey).toBe(activate.effectKey);
    const closed = confirm(active, inspectAction(active, resolution).draft);
    expect(replayAction(active, closed)).toEqual(closed.state);
    expect(closed.state.cards.filter(card => card.location.zone === 'extra')).toHaveLength(copies);
    expect(closed.state.cards.find(card => card.instanceId === source)?.location)
      .toMatchObject({ zone: 'spellTrap', face: 'up' });

    expectDraftRefusal(closed, activationDraft(closed, source, 'self', question =>
      question.kind === 'effect'
        ? select(question.candidates.find(row => row.effect?.effectKey === future.effectKey)!.id)
        : undefined), 'effect-timing-invalid');
    expectDirectRefusal(closed, directActivation(closed.state, source, future), 'effect-timing-invalid');
  }
});
