import { expect, it } from 'vitest';
import { applyNode, applyOperations, queryResponseEligibility, type ActivationRequirement, type EffectClause,
  type EffectDefinition, type ExecutableNode, type InstanceId, type RestrictionDefinition,
  type Selector } from '../../src/core';
import { checkQuantity } from '../../src/core/history/bindActions';
import { commitMoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction, orderTriggers } from '../moves/chainScene';
import { at, clause, definition, reference, select, selectorChoice, withEffects } from '../moves/draftScene';
import { activationDraft, directActivation, fieldMonster, fieldSpellTrap, normal, prepareCard, resolution, spellTrapActivation }
  from './activationAuditScene';
import { destroy, drawOne, findInDeck, namedDeckCard, namedSearchScene, opposingMonsters,
  prepareIgnition, runActivation } from './activationApplicabilityScene';
import { scene } from './basicAuditScene';

const evidenceIds = ['evidence:synthesis'];
const contract = (requirement: ActivationRequirement, obligation: 'optional' | 'mandatory' = 'optional') =>
  ({ requirement, obligation, evidenceIds });
const process = (clauseKey: string) => ({ kind: 'process', clauseKey } as const);
const present = (selector: Selector, minimum = 1) =>
  ({ kind: 'condition', condition: { kind: 'present', selector, minimum } } as const);

function verify(route: RouteSession, attempt: ReturnType<typeof runActivation>,
  status: '合法' | '情報不足' | '自動判定未対応' | '条件を満たさない',
  code = 'activation-applicability-unmet') {
  expect(route.state).toEqual(attempt.before);
  if (status === '条件を満たさない') {
    expect(attempt.direct).toMatchObject({ ok: false, status, diagnostic: { code } });
    expect(attempt.composed).toMatchObject({ kind: 'refusal', diagnostic: { code, status } });
    return;
  }
  expect(attempt.direct).toMatchObject({ ok: true, judgment: { status } });
  expect(attempt.composed).toMatchObject({ kind: 'complete' });
  if (attempt.composed.kind !== 'complete') throw new Error('Expected activation');
  expect(attempt.composed.session.nodes.at(-1)?.historical.judgment).toMatchObject({ status });
}

function verifyQuery(route: RouteSession, source: InstanceId,
  effect: EffectDefinition, expected: 'can' | 'cannot' | 'undecidable') {
  const card = route.state.cards.find(row => row.instanceId === source)!;
  const answer = queryResponseEligibility(route.state, route.state.window!, reference(effect),
    route.catalog, { player: 'self', source: at(card) });
  expect(answer.kind).toBe(expected);
  if (answer.kind === 'can') {
    expect(applyNode(route.state,
      directActivation(route.state, source, effect, 'self', answer.facts.clauses), route.catalog))
      .toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
}

it('[P21] [P23] checks optional destruction and drawing on the recorded board', () => {
  const destroyAll = prepareIgnition([destroy('wipe', opposingMonsters)],
    { activationContract: contract(process('wipe')) });
  const { ready, effect, source } = destroyAll;
  verify(ready, runActivation(ready, source, effect), '条件を満たさない');
  const target = ready.opening.hand[1].card.instanceId;
  for (const face of ['up', 'down'] as const) {
    const occupied = prepareCard(ready, target, {
      ...fieldMonster(0, 'opponent'), face, position: 'defense',
    });
    verify(occupied, runActivation(occupied, source, effect), '合法');
  }
  for (const deck of [[], [90006]]) {
    const draw = prepareIgnition([drawOne], { activationContract: contract(process('draw')) }, deck);
    verify(draw.ready, runActivation(draw.ready, draw.source, draw.effect),
      deck.length ? '合法' : '条件を満たさない');
  }
});

it('[P21.DeckMinimum] requires two eligible copies for the resolution clause and its referenced choice', () => {
  const selection = { ...selectorChoice('found', namedDeckCard), minimum: 2, maximum: 2 };
  const search = findInDeck({ side: 'actor', zones: ['deck'] });
  const choose = clause('choose', { kind: 'choose' },
    { phase: 'resolution', choices: [selection] });
  const subject = { ...search, choices: [], subjectChoice: selection.key };
  for (const clauses of [[{ ...search, choices: [selection] }], [choose, subject]]) {
    for (const remaining of [[], [90006], [90006, 90008], [90006, 90006]]) {
      const { ready, source, effect } = prepareIgnition(clauses, {
        activationContract: contract(process('search')),
      }, remaining);
      verify(ready, runActivation(ready, source, effect),
        remaining.filter(cid => cid === 90006).length === 2 ? '合法' : '条件を満たさない');
    }
  }
  const names = { ...namedDeckCard, konamiIds: [90006, 90007] };
  const { ready, source, effect } = prepareIgnition([
    { ...search, choices: [{ ...selection, selector: names }] },
  ], { activationContract: contract(process('search')) }, [90006, 90007]);
  verify(ready, runActivation(ready, source, effect), '合法');
  const restricted = withRestriction(ready, source, namedDeckCard, 'move', true);
  verify(restricted, runActivation(restricted, source, effect), '条件を満たさない');
});

it('[P21.DeckAttributes] uses the Main Deck origin bound for a Link predicate on either selector', () => {
  const deck: Selector = { side: 'actor', zones: ['deck'] };
  const link: Selector = { ...deck, attributes: { monsterTypes: ['link'] } };
  const { ready, source } = namedSearchScene([], 'minimum', {});
  expect(ready.state.cards).toContainEqual(expect.objectContaining({
    identity: expect.objectContaining({ kind: 'anonymous' }),
    location: { zone: 'deck', player: 'self' },
  }));
  for (const [action, choice] of [[deck, link], [link, deck]]) {
    const effect = definition([{ ...findInDeck(action), choices: [selectorChoice('found', choice)] }],
      { activationContract: contract(process('search')) });
    const route = withEffects(ready, effect);
    verify(route, runActivation(route, source, effect), '条件を満たさない');
  }
});

it('[P21.DeckAlternative] checks both deck alternatives and preserves the unnamed-card diagnostic', () => {
  const otherName = { ...namedDeckCard, konamiIds: [90008] };
  const field = { side: 'actor', zones: ['fieldSpell'], face: 'up' } as const;
  const search = definition([findInDeck(namedDeckCard)], {
    activationContract: contract({ kind: 'any', requirements: [
      present(namedDeckCard), { kind: 'all', requirements: [present(field), present(otherName)] },
    ] }),
  });
  for (const deck of [[90006], [90008], []]) {
    for (const hasField of [false, true]) {
      const { ready, source } = namedSearchScene(deck);
      const fieldCard = ready.opening.hand[2].card.instanceId;
      const route = withEffects(hasField ? prepareCard(ready, fieldCard, {
        zone: 'fieldSpell', player: 'self', controller: 'self', face: 'up', position: 'spellTrap',
        occurrenceId: 'occurrence:field',
      }) : ready, search);
      const expected = deck.includes(90006) || (hasField && deck.includes(90008));
      verify(route, runActivation(route, source, search), expected ? '合法' : '条件を満たさない');
    }
  }
  const { ready, source } = namedSearchScene([], 'minimum');
  const route = withEffects(ready, search);
  const attempt = runActivation(route, source, search);
  verify(route, attempt, '情報不足');
  expect(attempt.direct).toMatchObject({ judgment: { finding: { code: 'unnamed-cards',
    unnamedCardIds: [expect.any(String)] } } });
});

it('[P21.UnreadRequirement] distinguishes evidence-backed absence of a requirement from an unread passage', () => {
  for (const remaining of [[], [90006]]) {
    for (const requirement of [{ kind: 'none' },
      { kind: 'unsupported', reason: '適用範囲を確認できません。' }] as const) {
      const { ready, source, effect } = prepareIgnition([drawOne], {
        activationContract: contract(requirement),
      }, remaining);
      const result = runActivation(ready, source, effect);
      verify(ready, result, requirement.kind === 'none' ? '合法' : '自動判定未対応');
      if (requirement.kind === 'unsupported') {
        expect(result.direct).toMatchObject({ judgment: { evidenceIds, finding: {
          code: 'activation-applicability-unsupported', reason: expect.stringContaining(requirement.reason),
        } } });
      }
    }
  }
});

function summon(key: string, selector: Selector, subjectChoice?: string): EffectClause {
  return clause(key, { kind: 'summon', method: 'special', selector },
    { phase: 'resolution', subjectChoice });
}

it('uses the declared name to require an available target in the composer, direct commit and query', () => {
  const declared = 90001;
  const opener = definition([]);
  const response = definition([
    clause('name', { kind: 'declareName' }, { choices: [{
      kind: 'declareName', key: 'name', selector: { konamiIds: [declared] },
    }] }),
    clause('target', { kind: 'choose' }, { choices: [{
      kind: 'targets', key: 'card', minimum: 0, maximum: 1, requiredWhenAvailable: true,
      selector: { side: 'other', zones: ['monster'], relation: 'declaredName' },
    }] }),
  ], { konamiId: 90006, timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const setup = withEffects(scene([90001, 90006, 90002, 90003, 90004]), opener, response);
  const [target, source] = setup.state.cards;
  const ready = prepareCard(prepareCard(setup, target.instanceId, fieldMonster(0)),
    source.instanceId, fieldMonster(0, 'opponent'));
  const opened = confirm(ready, activationDraft(ready, target.instanceId));
  const answer = (cards: readonly typeof target.instanceId[]) => activationDraft(opened,
    source.instanceId, 'opponent', question => {
      if (question.kind === 'declareName') return { kind: 'name', konamiId: declared };
      if (question.kind === 'targets') {
        expect(question.minimum).toBe(1);
        return select(...cards);
      }
    });
  const send = (cards: readonly typeof target.instanceId[]) => applyNode(opened.state,
    directActivation(opened.state, source.instanceId, response, 'opponent', [{
      clauseKey: 'name', phase: 'activation', status: 'applied',
      choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: declared }],
      operations: [{ kind: 'declareName', player: 'opponent', historyKey: 'name', konamiId: declared }],
    }, {
      clauseKey: 'target', phase: 'activation', status: 'applied',
      choices: [{ kind: 'targets', choiceKey: 'card', cards }],
      operations: [],
    }]), opened.catalog);
  const before = structuredClone(opened.state);
  const cards = [target.instanceId];
  expect(send(cards)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(commitMoveDraft(opened, answer(cards))).toMatchObject({ kind: 'complete' });
  expect(send([])).toMatchObject({ ok: false, diagnostic: { code: 'activation-required-target-omitted' } });
  expect(commitMoveDraft(opened, answer([]))).toMatchObject({ kind: 'refusal' });
  expect(queryResponseEligibility(opened.state, opened.state.window!, reference(response),
    opened.catalog, { player: 'opponent', source: at(opened.state.cards[1]) })).toMatchObject({
    kind: 'can', facts: { clauses: expect.arrayContaining([
      expect.objectContaining({ clauseKey: 'target', choices: [
        { kind: 'targets', choiceKey: 'card', cards },
      ] }),
    ]) },
  });
  expect(opened.state).toEqual(before);
});

it('[P22.PreCostEligibility] [P22.PostCostTarget] Q&A 18699 checks the early witness and the post-payment target separately', () => {
  const hand: Selector = { side: 'actor', zones: ['hand'], konamiIds: [90006] };
  const banished: Selector = { side: 'actor', zones: ['banished'], face: 'up',
    attributes: { kinds: ['monster'] } };
  const eligible = { ...banished, konamiIds: [90006, 90007] };
  const { ready, source, effect } = prepareIgnition([
    clause('payment', { kind: 'move', selector: hand, to: 'banished', reason: 'banish',
      cause: 'cost', destinationFace: 'up' }),
    clause('select', { kind: 'choose' }, { choices: [{
      ...selectorChoice('target', banished), kind: 'targets',
    }] }),
    summon('summon', eligible, 'target'),
  ], { activationContract: contract({ kind: 'all', requirements: [
    { ...process('summon'), binding: { kind: 'unbound' } }, { ...process('summon'), at: 'afterCosts',
      binding: { kind: 'target', clauseKey: 'select', choiceKey: 'target' } },
  ] }) });
  const [, payment, eligibleId, ineligibleId] = ready.opening.hand.map(row => row.card.instanceId);
  const destination = { zone: 'banished', player: 'self', face: 'up' } as const;
  for (const [candidate, banned] of [[undefined, false], [ineligibleId, false],
    [eligibleId, false], [eligibleId, true]] as const) {
    const board = candidate ? prepareCard(ready, candidate, destination) : ready;
    const route = withRestriction(board, source, { ...eligible, konamiIds: [90007] }, 'move', banned);
    const entry = at(route.state.cards.find(card => card.instanceId === payment)!);
    const attempt = runActivation(route, source, effect, question =>
      question.kind === 'operand' || question.kind === 'targets' ? select(payment) : undefined, [{
      clauseKey: 'payment', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', card: entry, to: destination, cause: 'cost', reason: 'banish' }],
    }, {
      clauseKey: 'select', phase: 'activation', status: 'applied', operations: [],
      choices: [{ kind: 'targets', choiceKey: 'target', cards: [payment] }],
    }]);
    verify(route, attempt, candidate === eligibleId && !banned ? '合法' : '条件を満たさない');
  }
});

it('[P22.FreedZone] checks the slot freed by the selected payment', () => {
  for (const reason of ['release', 'discard'] as const) {
    const paysFromField = reason === 'release';
    const selector: Selector = { side: 'actor', zones: paysFromField ? ['monster'] : ['hand'],
      relation: paysFromField ? 'effectSource' : undefined };
    const { ready, source, effect } = prepareIgnition([
      clause('payment', { kind: 'move', selector, to: 'graveyard', reason, cause: 'cost' }),
      summon('summon', namedDeckCard),
    ], { activationContract: contract({ ...process('summon'), at: 'afterCosts' }) });
    const ids = ready.opening.hand.map(row => row.card.instanceId);
    const board = ids.slice(1).reduce((route, id, index) => prepareCard(route, id,
      fieldMonster(index + 1)), ready);
    const hand = { zone: 'hand', player: 'self' } as const;
    const to = { zone: 'graveyard', player: 'self' } as const;
    const spare = { ...board.state.cards.find(card => card.instanceId === ids[1])!,
      instanceId: 'instance:spare-payment' as const, location: hand };
    const full = { ...board, state: { ...board.state, cards: [...board.state.cards, spare] } };
    for (const route of [full, prepareCard(full, ids[2], to)]) {
      const cost = paysFromField ? at(route.state.cards[0]) : at(spare);
      const attempt = runActivation(route, source, effect, question =>
        question.kind === 'operand' ? select(cost.instanceId) : undefined, [{
        clauseKey: 'payment', phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: cost, to, reason, cause: 'cost' }],
      }]);
      verify(route, attempt, paysFromField || route !== full ? '合法' : '条件を満たさない');
    }
  }
});

it('[P22.ExactCost] binds the post-payment requirement to the exact card used as cost', () => {
  const hand: Selector = { side: 'actor', zones: ['hand'] };
  const graveyard: Selector = { ...namedDeckCard, zones: ['graveyard'] };
  const { ready, source, effect } = prepareIgnition([
    clause('pay', { kind: 'move', selector: hand, to: 'graveyard', reason: 'discard', cause: 'cost' }),
    summon('revive', graveyard),
  ], { activationContract: contract({ ...process('revive'), at: 'afterCosts',
    binding: { kind: 'payment', clauseKey: 'pay' } }) });
  for (const id of ready.opening.hand.slice(1, 3).map(entry => entry.card.instanceId)) {
    const card = ready.state.cards.find(row => row.instanceId === id)!;
    const attempt = runActivation(ready, source, effect, question =>
      question.kind === 'operand' ? select(id) : undefined, [{
      clauseKey: 'pay', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', card: at(card), to: { zone: 'graveyard', player: 'self' },
        reason: 'discard', cause: 'cost' }],
    }]);
    verify(ready, attempt, id === ready.opening.hand[1].card.instanceId ? '合法' : '条件を満たさない');
  }
});

function openRequiredTrigger(effect: EffectDefinition, remaining: number[], canOrder = true) {
  const ready = withEffects(scene([90001, 90006, 90007, 90003, 90004], remaining), effect);
  const source = ready.opening.hand[0].card.instanceId;
  const summonDraft = inspectAction(ready, normal, question => {
    if (question.kind === 'triggerOrder') return select(question.candidates[0].id);
    return question.kind === 'slot' ? select('monster/self/0') : select(source);
  });
  // 発動できない任意効果は順番にも入れられない。順番を指定せずに発動の拒否を確認する。
  const summoned = !canOrder || effect.activationContract?.obligation === 'mandatory'
    ? confirm(ready, summonDraft.draft) : orderTriggers(ready, summonDraft, source);
  return { route: summoned, source };
}

it('[P23] [P23.DeckExhaustedBanish] [P23.RequiredDraw] lets an established mandatory trigger activate with an empty deck', () => {
  const banish = clause('banish', { kind: 'banishTop', count: 1 }, { phase: 'resolution' });
  for (const operation of [banish, drawOne]) {
    for (const obligation of ['optional', 'mandatory'] as const) {
      for (const remaining of [[], [90008]]) {
        const effect = definition([operation], {
          timing: { phases: ['main1'], opportunity: 'trigger' },
          activationContract: contract(process(operation.key), obligation),
        });
        const canActivate = remaining.length > 0 || obligation === 'mandatory';
        const { route, source } = openRequiredTrigger(effect, remaining, canActivate);
        verify(route, runActivation(route, source, effect), canActivate ? '合法' : '条件を満たさない');
      }
    }
  }
});

it('[P23.PaymentAmount] [P23.ActivationBan] checks LP and an express prohibition on a mandatory activation', () => {
  const effect = definition([clause('payment', { kind: 'payLifePoints', amount: 600 }), drawOne], {
    timing: { phases: ['main1'], opportunity: 'trigger' },
    activationContract: contract(process('draw'), 'mandatory'),
  });
  const { route, source } = openRequiredTrigger(effect, []);
  const location = route.state.cards.find(card => card.instanceId === source)!.location;
  for (const lifePoints of [599, 600]) {
    const state = { ...route.state, players: { ...route.state.players,
      self: { ...route.state.players.self, lifePoints } } };
    const paid = { ...route, state };
    const outcomes: ExecutableNode['clauses'] = [{
      clauseKey: 'payment', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'payLifePoints', player: 'self', amount: 600 }],
    }];
    const attempt = runActivation(paid, source, effect, undefined, outcomes);
    verify(paid, attempt, lifePoints === 600 ? '合法' : '条件を満たさない',
      'life-point-payment-invalid');
    if (attempt.direct.ok) expect(attempt.direct.value.players.self.lifePoints).toBe(0);
    const restricted = { ...paid, state: { ...state, restrictions: [{
      id: 'restriction:lock', player: 'self' as const, startsAt: 'node:lock' as const,
      source: { instanceId: source, location }, definition: {
        key: 'lock', action: 'activate' as const, starts: 'application' as const,
        duration: 'endOfTurn' as const, forbidden: { side: 'actor' as const, zones: ['monster' as const] },
      },
    }] } };
    if (lifePoints === 600) {
      verify(restricted, runActivation(restricted, source, effect, undefined, outcomes),
        '条件を満たさない', 'restriction-violated');
    }
  }
});

it('[B18.MandatoryTarget] [P23.MandatoryTarget] requires an eligible target only when one exists', () => {
  const selector: Selector = { side: 'actor', zones: ['graveyard'], konamiIds: [90006] };
  const effect = definition([clause('target', { kind: 'choose' }, { choices: [{
    ...selectorChoice('monster', selector), kind: 'targets', minimum: 0, requiredWhenAvailable: true,
  }] }), summon('revive', selector, 'monster')], {
    timing: { phases: ['main1'], opportunity: 'trigger' },
    activationContract: contract(process('revive'), 'mandatory'),
  });
  const { route, source } = openRequiredTrigger(effect, []);
  const target = route.opening.hand[1].card.instanceId;
  const present = prepareCard(route, target, { zone: 'graveyard', player: 'self' });
  const attempt = (board: RouteSession, cards: typeof target[]) =>
    runActivation(board, source, effect, question =>
      question.kind === 'targets' ? select(...cards) : undefined, [{
      clauseKey: 'target', phase: 'activation', status: 'applied', operations: [],
      choices: [{ kind: 'targets', choiceKey: 'monster', cards }],
    }]);
  verify(route, attempt(route, []), '合法');
  verify(present, attempt(present, [target]), '合法');
  const omitted = attempt(present, []);
  expect(present.state).toEqual(omitted.before);
  expect(omitted.composed).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'draft-answer-invalid' } });
  expect(omitted.direct).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'activation-required-target-omitted' } });
});

it('adds an eligible response opportunity while preserving the ordinary opportunity and evaluator 6', () => {
  const opener = definition([]);
  const fast: EffectDefinition = definition([], {
    konamiId: 90006, activationContract: contract({ kind: 'none' }),
    timing: { phases: ['main1'], opportunity: 'open', conditional: {
      opportunity: 'linkResponse',
      condition: { kind: 'present', minimum: 1, selector: opposingMonsters },
    } },
  });
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), opener, fast);
  const [first, source] = base.opening.hand.map(card => card.card.instanceId);
  const author = prepareCard(base, first, fieldMonster(0));
  const active = confirm(author, activationDraft(author, first));
  const query = (route: RouteSession) => queryResponseEligibility(route.state, route.state.window!,
    reference(fast), route.catalog, { player: 'opponent' });
  expect(query(active)).toMatchObject({ kind: 'can' });
  const direct = directActivation(active.state, source, fast, 'opponent');
  const result = applyNode(active.state, direct, active.catalog);
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'source-mismatch' } });
  const opponent = prepareCard(active, source, fieldMonster(0, 'opponent'));
  const response = directActivation(opponent.state, source, fast, 'opponent');
  const invoked = applyNode(opponent.state, response, opponent.catalog);
  expect(invoked, invoked.ok ? undefined : JSON.stringify(invoked.diagnostic)).toMatchObject({ ok: true,
    judgment: { status: '合法' } });
  expect(commitMoveDraft(opponent, activationDraft(opponent, source, 'opponent')))
    .toMatchObject({ kind: 'complete' });
  expect(applyNode(opponent.state, { ...response, versions: { ...response.versions, evaluator: '6' } },
    opponent.catalog, 'replay')).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  const absent = prepareCard(opponent, first, { zone: 'graveyard', player: 'self' });
  expect(query(absent)).toMatchObject({ kind: 'cannot', code: 'effect-timing-invalid' });
  expect(applyNode(absent.state, response, absent.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'effect-timing-invalid' } });
  expect(commitMoveDraft(absent, activationDraft(absent, source, 'opponent'))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'effect-timing-invalid' },
  });
  const ordinary = prepareCard(author, source, fieldMonster(1));
  verify(ordinary, runActivation(ordinary, source, fast), '合法');
});

it('[P24] checks the declared draw, destroy or recovery option before accepting its LP payment', () => {
  const options = ['draw', 'destroy', 'recover'];
  for (const remaining of [[], [90006]]) {
    const { ready, source, effect } = prepareIgnition([
      clause('pay', { kind: 'payLifePoints', amount: 1000 }),
      clause('mode', { kind: 'choose' }, { choices: [{ kind: 'option', key: 'mode',
        optionKeys: options, optionLabels: { draw: 'draw', destroy: 'destroy', recover: 'recover' } }] }),
      { ...drawOne, whenOption: { choiceKey: 'mode', optionKey: 'draw' } },
      { ...destroy('destroy', opposingMonsters), whenOption: { choiceKey: 'mode', optionKey: 'destroy' } },
      clause('recover', { kind: 'choose' }, { phase: 'resolution',
        whenOption: { choiceKey: 'mode', optionKey: 'recover' } }),
    ], { activationContract: contract({ kind: 'option', clauseKey: 'mode', choiceKey: 'mode',
      options: { draw: process('draw'), destroy: process('destroy'), recover: { kind: 'none' } } }) },
    remaining);
    const route = prepareCard(ready, ready.opening.hand[1].card.instanceId, fieldMonster(0, 'opponent'));
    for (const optionKey of options) {
      const result = runActivation(route, source, effect, question =>
        question.kind === 'option' ? select(optionKey) : undefined, [{
        clauseKey: 'pay', phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'payLifePoints', player: 'self', amount: 1000 }],
      }, { clauseKey: 'mode', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] }]);
      verify(route, result, optionKey !== 'draw' || remaining.length ? '合法' : '条件を満たさない');
      if (result.direct.ok) expect(result.direct.value.players.self.lifePoints)
        .toBe(route.state.players.self.lifePoints - 1000);
    }
  }
});

it('[P24.OptionalTail] [P24.OptionalRevival] requires the search while leaving optional draw and revival out of the contract', () => {
  const field = { side: 'actor', zones: ['graveyard'], relation: 'effectSource' } as const;
  for (const tail of [drawOne, summon('revive', field)]) {
    const effect = definition([findInDeck(namedDeckCard), { ...tail, isMandatory: false }], {
      activationContract: contract(process('search')),
    });
    for (const remaining of [[90006], [90008], [90006, 90008]]) {
      const { ready, source } = namedSearchScene(remaining);
      const route = withEffects(ready, effect);
      verify(route, runActivation(route, source, effect),
        remaining.includes(90006) ? '合法' : '条件を満たさない');
    }
  }
});

it('[P24.ConditionalTail] requires three cards only when three different names are face-up', () => {
  const faceUp: Selector = { side: 'actor', zones: ['monster'], face: 'up' };
  const three = clause('three', { kind: 'draw', count: 3 }, { phase: 'resolution' });
  for (const deck of [[], [90008], [90008, 90006], [90008, 90006, 90007]]) {
    const { ready, source, effect } = prepareIgnition([drawOne, three], {
      activationContract: contract({ kind: 'if',
        test: { kind: 'distinctNames', selector: faceUp, minimum: 3 },
        then: process('three'), otherwise: process('draw') }),
    }, deck);
    const [, first, second] = ready.opening.hand.map(row => row.card.instanceId);
    const board = prepareCard(ready, first, fieldMonster(1));
    for (const face of ['down', 'up'] as const) {
      const route = prepareCard(board, second, { ...fieldMonster(2), face });
      verify(route, runActivation(route, source, effect), deck.length >= (face === 'up' ? 3 : 1)
        ? '合法' : '条件を満たさない');
    }
  }
});

it('[P24.RequiredReturn] [P24.IndependentSet] Q&A 15748 / 19266 distinguishes a required return from an independent later Set', () => {
  const own: Selector = { side: 'actor', zones: ['monster'], relation: 'effectSource' };
  const returned = clause('return', { kind: 'move', selector: opposingMonsters,
    to: 'hand', reason: 'return', cause: 'effect' }, { phase: 'resolution' });
  const set = clause('set', { kind: 'move', selector: { side: 'either', zones: ['graveyard'] },
    to: 'spellTrap', reason: 'place', cause: 'effect' }, { phase: 'resolution' });
  for (const required of [false, true]) {
    const tail = required ? returned : set;
    const { ready, source, effect } = prepareIgnition([destroy('destroy', own), tail], {
      activationContract: contract({ kind: 'all', requirements: [process('destroy'),
        required ? process('return') : { kind: 'none' }] }),
    });
    verify(ready, runActivation(ready, source, effect), required ? '条件を満たさない' : '合法');
    const withOpponent = prepareCard(ready, ready.opening.hand[1].card.instanceId,
      fieldMonster(0, 'opponent'));
    verify(withOpponent, runActivation(withOpponent, source, effect), '合法');
  }
});

it('[P24.DeckRefill] checks the pre-existing deck count only for the contract that requires it', () => {
  const hand: Selector = { side: 'actor', zones: ['hand'], konamiIds: [90006] };
  const refill = clause('refill', { kind: 'move', selector: hand, to: 'deck',
    reason: 'return', cause: 'effect' }, { phase: 'resolution' });
  for (const remaining of [[], [90007]]) {
    for (const needsCardBeforeRefill of [false, true]) {
      const { ready, source, effect } = prepareIgnition([refill, drawOne], {
        activationContract: contract({ kind: 'all', requirements: [process('refill'),
          needsCardBeforeRefill ? process('draw') : { kind: 'none' }] }),
      }, remaining);
      verify(ready, runActivation(ready, source, effect),
        !needsCardBeforeRefill || remaining.length ? '合法' : '条件を満たさない');
    }
  }
});

it('[P24.AlreadyNegated] [P24.ZeroAttack] binds applicability to the chosen monster rather than a different eligible one', () => {
  const selector = { ...opposingMonsters, face: 'up' } as const;
  const targetBinding = { kind: 'target', clauseKey: 'target', choiceKey: 'monster' } as const;
  for (const requiresNegation of [true, false]) {
    const { ready, source, effect } = prepareIgnition([
      clause('target', { kind: 'choose' }, { choices: [{
        ...selectorChoice('monster', selector), kind: 'targets',
      }] }),
      clause('negate', { kind: 'negateInstance', selector: { ...selector, forEffectNegation: true },
        duration: 'endOfTurn' }, { phase: 'resolution', subjectChoice: 'monster' }),
      destroy('other-process', { ...selector, konamiIds: [90006] }),
    ], { activationContract: contract({ kind: 'process',
      clauseKey: requiresNegation ? 'negate' : 'other-process', binding: targetBinding }) });
    const ids = ready.opening.hand.slice(1, 3).map(entry => entry.card.instanceId);
    const route = prepareCard(prepareCard(ready, ids[0], fieldMonster(0, 'opponent')),
      ids[1], fieldMonster(1, 'opponent'));
    for (const hasNegation of [true, false]) {
      const checked = { ...route, state: { ...route.state, negatedEffects: hasNegation ? [{
        occurrence: { instanceId: ids[0], occurrenceId: fieldMonster(0, 'opponent').occurrenceId },
        duration: 'endOfTurn' as const, turn: route.state.turn,
      }] : [] } };
      for (const id of requiresNegation ? [ids[0]] : ids) {
        const choice = [{ kind: 'targets', choiceKey: 'monster', cards: [id] }] as const;
        verify(checked, runActivation(checked, source, effect, question =>
          question.kind === 'targets' ? select(id) : undefined, [{
          clauseKey: 'target', phase: 'activation', status: 'applied', operations: [], choices: choice,
        }]), (requiresNegation ? !hasNegation : id === ids[0]) ? '合法' : '条件を満たさない');
      }
    }
  }
});

it('[P17.AddProhibition] [P25.RevealAndAdd] requires permission to add even when the contract leaves the reveal result open', () => {
  const deck: Selector = { side: 'actor', zones: ['deck'] };
  const reveal = clause('reveal', { kind: 'reveal', selector: deck }, { phase: 'resolution' });
  const search = findInDeck(namedDeckCard);
  for (const remaining of [[90008], [90006]]) {
    const { ready, source } = prepareIgnition([], {}, remaining);
    for (const needsPermission of [true, false]) {
      const effect = definition([reveal, { ...search, isMandatory: needsPermission }], {
        activationContract: contract({ kind: 'all', requirements: [process('reveal'),
          needsPermission ? { kind: 'unrestricted', clauseKey: 'search' } : { kind: 'none' }] }),
      });
      for (const isBanned of [true, false]) {
        const route = withEffects(withRestriction(ready, source, deck, 'move', isBanned), effect);
        verify(route, runActivation(route, source, effect), isBanned && needsPermission
          ? '条件を満たさない' : '合法');
      }
    }
  }
});

it('[P17.BranchingEffects] uses the declared alternative requirement under a search prohibition', () => {
  const search = findInDeck(namedDeckCard);
  const other: Selector = { side: 'actor', zones: ['deck'], konamiIds: [90008] };
  const effect = definition([search], { activationContract: contract({
    kind: 'any', requirements: [process('search'), present(other)],
  }) });
  for (const deck of [[90006], [90008], []]) {
    const { ready, source } = namedSearchScene(deck);
    const route = withEffects(withRestriction(ready, source, namedDeckCard, 'move', true), effect);
    verify(route, runActivation(route, source, effect),
      deck.includes(90008) ? '合法' : '条件を満たさない');
  }
});

function withRestriction(route: RouteSession, source: typeof route.state.cards[number]['instanceId'],
  forbidden: Selector, action: 'move' | 'summon', isBanned: boolean) {
  if (!isBanned) return route;
  return { ...route, state: { ...route.state, restrictions: [{
    id: 'restriction:bar', player: 'self' as const, startsAt: 'node:bar' as const,
    source: at(route.state.cards.find(card => card.instanceId === source)!),
    definition: { key: 'bar', action, forbidden, starts: 'application' as const,
      duration: 'endOfTurn' as const },
  }] } };
}

it('[P25.ProhibitionBeforeReplacement] checks the named move prohibition before resolution', () => {
  const send = clause('send', { kind: 'move', selector: namedDeckCard, to: 'graveyard',
    reason: 'send', cause: 'effect' }, { phase: 'resolution' });
  const { ready, source, effect } = prepareIgnition([send], {
    activationContract: contract(process(send.key)),
  });
  for (const banned of [true, false]) {
    const route = withRestriction(ready, source, namedDeckCard, 'move', banned);
    verify(route, runActivation(route, source, effect), banned ? '条件を満たさない' : '合法');
  }
});

it('[P25] applies a blanket prohibition to the intersection of action and choice selectors', () => {
  const action: Selector = { side: 'actor', zones: ['deck', 'graveyard'],
    attributes: { kinds: ['monster'] } };
  const choice: Selector = { side: 'either', zones: ['deck'],
    attributes: { monsterTypes: ['effect'] } };
  const forbidden: Selector = { side: 'actor', zones: ['deck'],
    attributes: { kinds: ['monster'], monsterTypes: ['effect'] } };
  const search = { ...findInDeck(action), choices: [selectorChoice('found', choice)] };
  for (const requirement of [process('search'), { kind: 'unrestricted', clauseKey: 'search' } as const]) {
    const remaining = requirement.kind === 'process' ? [90006] : [];
    const { ready, source, effect } = prepareIgnition([search],
      { activationContract: contract(requirement) }, remaining);
    verify(ready, runActivation(ready, source, effect), '合法');
    const blocked = withRestriction(ready, source, forbidden, 'move', true);
    verify(blocked, runActivation(blocked, source, effect), '条件を満たさない');
  }
  const own: Selector = { side: 'actor', zones: ['monster'], relation: 'effectSource' };
  const { ready, source, effect } = prepareIgnition([destroy('destroy', own)], {
    activationContract: contract({ kind: 'unrestricted', clauseKey: 'destroy' }),
  });
  const blocked = withRestriction(ready, source, own, 'move', true);
  verify(blocked, runActivation(blocked, source, effect), '条件を満たさない');
  const other = ready.opening.hand[1].card.instanceId;
  const differentSource = withRestriction(prepareCard(ready, other, fieldMonster(1)),
    other, own, 'move', true);
  verify(differentSource, runActivation(differentSource, source, effect), '合法');
});

it('[P25] keeps a source-relative prohibition after a position change in the same occurrence', () => {
  const own: Selector = { side: 'actor', zones: ['monster'], relation: 'effectSource' };
  for (const requirement of [process('destroy'), { kind: 'unrestricted', clauseKey: 'destroy' } as const]) {
    const { ready, source, effect } = prepareIgnition([destroy('destroy', own)],
      { activationContract: contract(requirement) });
    const blocked = withRestriction(ready, source, own, 'move', true);
    const changed = { ...fieldMonster(0), position: 'defense' } as const;
    const sameOccurrence = prepareCard(blocked, source, changed);
    verify(sameOccurrence, runActivation(sameOccurrence, source, effect), '条件を満たさない');
    const newOccurrence = prepareCard(blocked, source, {
      ...changed, occurrenceId: 'occurrence:returned',
    });
    verify(newOccurrence, runActivation(newOccurrence, source, effect), '合法');
  }
});

it('[P25] keeps a source-relative prohibition from the hand after the source moves to the graveyard', () => {
  const fromHand: Selector = { side: 'actor', zones: ['hand'], relation: 'effectSource' };
  const fromGraveyard: Selector = { ...fromHand, zones: ['graveyard'] };
  const restriction: RestrictionDefinition = { key: 'graveyard-ban', action: 'move',
    forbidden: fromGraveyard, starts: 'application', duration: 'endOfTurn' };
  const handEffect = definition([
    clause('ban', { kind: 'restrict', restriction }, { phase: 'resolution' }),
    clause('discard', { kind: 'move', selector: fromHand, to: 'graveyard',
      cause: 'effect', reason: 'discard' }, { phase: 'resolution' }),
  ], { effectKey: 'hand-ban' });
  const ready = withEffects(scene([90001, 90001, 90002, 90003, 90004]), handEffect);
  const [source, otherCopy] = ready.opening.hand.map(row => row.card.instanceId);
  const active = confirm(ready, activationDraft(ready, source));
  const resolved = confirm(active, inspectAction(active, resolution, question =>
    question.kind === 'operand' ? select(source) : undefined).draft);
  expect(resolved.state.restrictions).toMatchObject([{
    source: { instanceId: source, location: { zone: 'hand' } }, definition: restriction,
  }]);
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  expect(resolved.state.cards.find(card => card.instanceId === source)?.location).toEqual(graveyard);
  const otherInGraveyard = prepareCard(resolved, otherCopy, graveyard);
  for (const requirement of [process('banish'), { kind: 'unrestricted', clauseKey: 'banish' } as const]) {
    const effect = definition([clause('banish', { kind: 'move', selector: fromGraveyard,
      to: 'banished', destinationFace: 'up', cause: 'effect', reason: 'banish' }, {
      phase: 'resolution',
    })], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract(requirement) });
    const route = withEffects(otherInGraveyard, handEffect, effect);
    for (const id of [source, otherCopy]) {
      const blocked = id === source;
      const attempt = runActivation(route, id, effect, question => {
        if (question.kind === 'effect') return select(question.candidates.find(candidate =>
          candidate.effect?.effectKey === effect.effectKey)!.id);
      });
      verify(route, attempt, blocked ? '条件を満たさない' : '合法');
      const sourceCard = route.state.cards.find(card => card.instanceId === id)!;
      expect(queryResponseEligibility(route.state, route.state.window!, reference(effect),
        route.catalog, { player: 'self', source: at(sourceCard) })).toMatchObject(blocked
        ? { kind: 'cannot', code: 'activation-applicability-unmet' } : { kind: 'can' });
    }
  }
});

it('[P25] gives process and unrestricted the same source-restriction verdict before and after costs', () => {
  const hand = { zone: 'hand', player: 'self' } as const;
  const ownHand = { side: 'actor', zones: ['hand'], relation: 'effectSource' } as const;
  const ownGraveyard = { ...ownHand, zones: ['graveyard'] } as const;
  const ownField = { ...ownHand, zones: ['monster'] } as const;
  const ready = scene([90001, 90001, 90008, 90003, 90004], [90001]);
  const [source, other, opener] = ready.opening.hand.map(row => row.card.instanceId);
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(opener)).draft);
  const handBan = withRestriction(opened, source, ownHand, 'move', true);
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const graveyardRestriction = withRestriction(opened, source, ownGraveyard, 'move', true);
  const graveyardBan = prepareCard(graveyardRestriction, source, graveyard);
  const field = fieldMonster(1);
  const fieldBan = withRestriction(prepareCard(opened, source, field), source, ownField, 'move', true);
  const changedPosition = prepareCard(fieldBan, source, { ...field, position: 'defense' });
  const newOccurrence = prepareCard(fieldBan, source, { ...field, occurrenceId: 'occurrence:reentered' });
  const fieldNameBan = withRestriction(prepareCard(opened, source, field), source,
    { side: 'actor', zones: ['monster'], konamiIds: [90001] }, 'move', true);
  const candidates = [source, ready.opening.remaining.main[0].instanceId];
  const firstDraw = 'instance:restriction-draw';
  const redraw = 'instance:restriction-redraw';

  function returnAndDraw(route: RouteSession, returned: typeof source, resultId: typeof source) {
    const state = valueOf(applyOperations(route.state, [{
      kind: 'move', card: { instanceId: returned, location: hand },
      to: { zone: 'deck', player: 'self' }, reason: 'return', cause: 'effect',
    }, { kind: 'shuffle', player: 'self', outcome: 'unknown' }, {
      kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates }],
    }], { nodeId: 'node:restriction-redraw', catalog: route.catalog, evaluator: '7' }));
    return { ...route, state };
  }

  const drawn = returnAndDraw(graveyardRestriction, source, firstDraw);
  const possiblySame = prepareCard(drawn, firstDraw, graveyard);
  const firstDrawBan = withRestriction(drawn, firstDraw, ownGraveyard, 'move', true);
  const redrawnInHand = returnAndDraw(firstDrawBan, firstDraw, redraw);
  const retired = prepareCard(redrawnInHand, redraw, graveyard);
  expect(retired.state.retiredDeckResults).toContain(firstDraw);
  const boards = [
    ['same card', handBan, source, ownHand, '条件を満たさない', undefined],
    ['other card', handBan, other, ownHand, '合法', undefined],
    ['possibly-same redraw', possiblySame, firstDraw, ownGraveyard, '情報不足', firstDraw],
    ['retired draw', retired, redraw, ownGraveyard, '情報不足', firstDraw],
    ['position change', changedPosition, source, ownField, '条件を満たさない', undefined],
    ['new field occurrence', newOccurrence, source, ownField, '合法', undefined],
    ['known field source forbidden by CID', fieldNameBan, source, ownField, '条件を満たさない', undefined],
    ['hand-to-graveyard move', graveyardBan, source, ownGraveyard, '条件を満たさない', undefined],
    ['redrawn source discarded as cost', redrawnInHand, redraw, ownGraveyard, '情報不足', firstDraw, true],
  ] as const;
  const discardSource = clause('discard-source', { kind: 'move', selector: ownHand,
    to: 'graveyard', cause: 'cost', reason: 'discard' });
  for (const [label, board, id, selector, status, unnamed, paysSource] of boards) {
    const results = [];
    const requirements: ActivationRequirement[] = [process('banish'),
      { kind: 'unrestricted', clauseKey: 'banish' },
      { kind: 'distinctProcesses', clauseKeys: ['banish'] }];
    for (const { requirement, throughChoice } of requirements.flatMap(requirement =>
      [false, true].map(throughChoice => ({ requirement, throughChoice })))) {
      const actionSelector = throughChoice ? { side: selector.side, zones: selector.zones } : selector;
      const banish = clause('banish', { kind: 'move', selector: actionSelector, to: 'banished',
        destinationFace: 'up', cause: 'effect', reason: 'banish' }, {
        phase: 'resolution', choices: throughChoice ? [selectorChoice('source-card', selector)] : [],
      });
      const effect = definition(paysSource ? [discardSource, banish] : [banish], {
        timing: { opportunity: 'response', phases: ['main1'] },
        activationContract: contract(paysSource ? { ...requirement, at: 'afterCosts' } : requirement),
      });
      const route = withEffects(board, effect);
      const card = route.state.cards.find(card => card.instanceId === id)!;
      const attempt = runActivation(route, id, effect, question =>
        paysSource && question.kind === 'operand' ? select(id) : undefined, paysSource ? [{
        clauseKey: discardSource.key, phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: at(card), to: graveyard, cause: 'cost', reason: 'discard' }],
      }] : []);
      const answer = queryResponseEligibility(route.state, route.state.window!, reference(effect),
        route.catalog, { player: 'self', source: at(card) });
      const judgment = attempt.direct.ok ? attempt.direct.judgment?.status : attempt.direct.status;
      const diagnostic = attempt.composed.kind === 'refusal' ? attempt.composed.diagnostic : undefined;
      const composed = attempt.composed.kind === 'complete'
        ? attempt.composed.session.nodes.at(-1)?.historical.judgment.status
        : diagnostic && 'status' in diagnostic ? diagnostic.status : undefined;
      results.push([judgment, composed, answer.kind]);
      verify(route, attempt, status);
      if (paysSource) {
        expect(attempt.direct.ok && attempt.direct.value.cards.find(row => row.instanceId === id)
          ?.location, label).toEqual(graveyard);
      }
      const expectedQuery = status === '合法' ? 'can' : status === '情報不足' ? 'undecidable' : 'cannot';
      expect(answer.kind, label).toBe(expectedQuery);
      if (answer.kind === 'can') {
        expect(applyNode(route.state,
          directActivation(route.state, id, effect, 'self', answer.facts.clauses), route.catalog),
        label).toMatchObject({ ok: true, judgment: { status: '合法' } });
      }
      const operationBoard = paysSource && attempt.direct.ok ? attempt.direct.value : route.state;
      const operand = operationBoard.cards.find(row => row.instanceId === id)!;
      const operation = applyOperations(operationBoard, [{ kind: 'move', card: at(operand),
        to: { zone: 'banished', face: 'up', player: 'self' }, cause: 'effect', reason: 'banish',
      }], { nodeId: 'node:source-banished', evaluator: '7', actor: 'self', catalog: route.catalog });
      expect(operation.ok ? '合法' : operation.status, label).toBe(status);
      if (unnamed) {
        const finding = { code: 'unnamed-cards', unnamedCardIds: [unnamed],
          reason: expect.stringContaining('ドロー') };
        expect(attempt.direct, label).toMatchObject({ judgment: { finding } });
        expect(attempt.composed.kind === 'complete'
          && attempt.composed.session.nodes.at(-1)?.historical.judgment.finding, label)
          .toMatchObject(finding);
        expect(answer.missingFacts, label).toEqual(expect.arrayContaining([
          expect.objectContaining(finding),
        ]));
      }
    }
    for (const result of results) expect(result, label).toEqual(results[0]);
  }
});

it('[P25] agrees with the move operation across equivalent encodings, exceptions and combined bans', () => {
  const deck: Selector = { side: 'actor', zones: ['deck'] };
  const first = { ...deck, konamiIds: [90006] };
  const second = { ...deck, konamiIds: [90007] };
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90006, 90007]);
  const source = ready.opening.hand[0].card.instanceId;
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const blanket = withRestriction(opened, source, deck, 'move', true).state.restrictions[0];
  const cases = [
    { selector: first, rules: [{ ...blanket, definition: { ...blanket.definition, exceptAny: [second] } }] },
    { selector: first, rules: [{ ...blanket, definition: { ...blanket.definition, exceptAny: [first] } }] },
    { selector: { ...deck, konamiIds: [90006, 90007] },
      rules: [first, second].map((forbidden, index) => ({ ...blanket, id: `ban:${index}`,
        definition: { ...blanket.definition, forbidden } })) },
    { selector: { ...deck, konamiIds: [90006, 90007] }, present: [] as number[], permitted: false,
      rules: [first, second].map((forbidden, index) => ({ ...blanket, id: `ban:${index}`,
        definition: { ...blanket.definition, forbidden } })) },
    { selector: { ...deck, konamiIds: [90006, 90007] }, present: [] as number[], permitted: false,
      rules: [{ ...blanket, definition: { ...blanket.definition, exceptAny: [second] } },
        { ...blanket, id: 'ban:second', definition: { ...blanket.definition, forbidden: second } }] },
    ...[[], [90006], [90007]].map(present => ({ selector: { ...deck, konamiIds: [90006, 90007] },
      present, permitted: true, rules: [{ ...blanket,
        definition: { ...blanket.definition, forbidden: first } }] })),
  ];
  for (const { selector, rules, present, permitted } of cases) {
    const moved = present ? opened.state.cards.flatMap(card => card.location.zone === 'deck'
      && card.identity.kind === 'known' && !present.includes(card.identity.konamiId)
      ? [{ kind: 'move', card: at(card), to: { zone: 'graveyard', player: 'self' },
        reason: 'send', cause: 'effect' } as const] : []) : [];
    const prepared = moved.length ? valueOf(applyOperations(opened.state, moved, {
      nodeId: 'node:prepare-permission-scope', evaluator: '7', actor: 'self', catalog: opened.catalog,
    })) : opened.state;
    const board = { ...opened, state: { ...prepared, restrictions: rules } };
    const results = board.state.cards.filter(card => card.location.zone === 'deck'
      && card.identity.kind === 'known' && selector.konamiIds.includes(card.identity.konamiId))
      .map(card => applyOperations(board.state, [{ kind: 'move', card: at(card),
        to: { zone: 'hand', player: 'self' }, reason: 'addToHand', cause: 'effect' }], {
        nodeId: 'node:check-process', actor: 'self', catalog: board.catalog, evaluator: '7',
      }));
    const executable = results.some(result => result.ok);
    for (const requirement of [process('search'), { kind: 'unrestricted', clauseKey: 'search' },
      { kind: 'distinctProcesses', clauseKeys: ['search'] }] satisfies ActivationRequirement[]) {
      const legal = requirement.kind === 'unrestricted' ? permitted ?? executable : executable;
      for (const predicateOnChoice of [false, true]) {
        const search = { ...findInDeck(predicateOnChoice ? deck : selector),
          choices: [selectorChoice('operand', predicateOnChoice ? selector : deck)] };
        const effect = definition([search], { timing: { opportunity: 'response', phases: ['main1'] },
          activationContract: contract(requirement) });
        const route = withEffects(board, effect);
        verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
        verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
      }
    }
  }
});

it('[P25] checks the recorded target against the move prohibition at either timing', () => {
  const selector = { side: 'actor', zones: ['graveyard'] } as const;
  const targetChoice = { ...selectorChoice('target', selector), kind: 'targets' } as const;
  const choose = clause('choose', { kind: 'choose' }, { choices: [targetChoice] });
  const banish = clause('banish', { kind: 'move', selector, to: 'banished',
    destinationFace: 'up', cause: 'effect', reason: 'banish' }, {
    phase: 'resolution', subjectChoice: targetChoice.key,
  });
  const ready = scene([90001, 90006, 90007, 90003, 90004], []);
  const [source, prohibited, permitted] = ready.opening.hand.map(row => row.card.instanceId);
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const grave = { zone: 'graveyard', player: 'self' } as const;
  const board = withRestriction(prepareCard(prepareCard(opened, prohibited, grave), permitted, grave),
    source, { ...selector, konamiIds: [90006] }, 'move', true);
  for (const timing of ['beforeCosts', 'afterCosts'] as const) {
    const effect = definition([choose, banish], {
      timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract({ ...process(banish.key), at: timing }),
    });
    const route = withEffects(board, effect);
    for (const id of [prohibited, permitted]) {
      const card = route.state.cards.find(row => row.instanceId === id)!;
      const result = applyOperations(route.state, [{ kind: 'move', card: at(card), cause: 'effect',
        reason: 'banish', to: { zone: 'banished', player: 'self', face: 'up' } }],
      { nodeId: 'node:banish-target', actor: 'self', catalog: route.catalog, evaluator: '7' });
      expect(result.ok).toBe(id === permitted);
      const attempt = runActivation(route, source, effect,
        question => question.kind === 'targets' ? select(id) : undefined, [{
          clauseKey: choose.key, phase: 'activation', status: 'applied', operations: [],
          choices: [{ kind: 'targets', choiceKey: targetChoice.key, cards: [id] }],
        }]);
      verify(route, attempt, result.ok ? '合法' : '条件を満たさない');
    }
    verifyQuery(route, source, effect, 'can');
    const card = route.state.cards.find(row => row.instanceId === source)!;
    expect(queryResponseEligibility(route.state, route.state.window!, reference(effect),
      route.catalog, { player: 'self', source: at(card) })).toMatchObject({
      kind: 'can', facts: { clauses: [{ choices: [{ cards: [permitted] }] }] },
    });
  }
});

it('[P25] requires a distinct Set destination per card and excludes reserved operands', () => {
  const hand = { side: 'actor', zones: ['hand'], konamiIds: [90002, 90003] } as const;
  for (const { free, reserved, count } of [
    { free: 1, reserved: [], count: 2 }, { free: 2, reserved: [], count: 2 },
    { free: 2, reserved: [1], count: 2 }, { free: 2, reserved: [1], count: 1 },
  ]) {
    const ready = scene([90001, 90002, 90003, 90004, 90008], [90002, 90003, 90002, 90003], reserved);
    const [source, first, second] = ready.opening.hand.map(row => row.card.instanceId);
    const opened = confirm(ready, inspectAction(ready, normal, question =>
      question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
    const board = opened.state.cards.filter(card => card.location.zone === 'deck').slice(0, 5 - free)
      .reduce((route, card, index) => prepareCard(route, card.instanceId, fieldSpellTrap(index, 'down')),
        opened);
    const selector = count === 1 ? { ...hand, konamiIds: [90002] } : hand;
    const set = clause('set', { kind: 'move', selector, to: 'spellTrap', destinationFace: 'down',
      reason: 'place', cause: 'effect' }, { phase: 'resolution', choices: [
      { ...selectorChoice('cards', selector), minimum: count, maximum: count },
    ] });
    const effect = definition([set], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract(process(set.key)) });
    const route = withEffects(board, effect);
    const operations = [first, second].slice(0, count).map((id, index) => ({
      kind: 'move', cause: 'effect', reason: 'place',
      card: at(route.state.cards.find(row => row.instanceId === id)!),
      to: { ...fieldSpellTrap(free === 1 ? 4 : 3 + index, 'down'),
        occurrenceId: `occurrence:set-${index}` },
    } as const));
    const outcome = applyOperations(route.state, operations, {
      nodeId: 'node:place-pair', actor: 'self', catalog: route.catalog, evaluator: '7',
    });
    expect(outcome.ok).toBe(free >= count && reserved.length === 0);
    if (reserved.length) expect(outcome).toMatchObject({ diagnostic: { code: 'reserved-hand-choice' } });
    verify(route, runActivation(route, source, effect), outcome.ok ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, outcome.ok ? 'can' : 'cannot');
  }
});

it('[P25] keeps Main and Extra Monster Zone assignments distinct in a grouped summon', () => {
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90006, 90006]);
  const [source, ...fillers] = ready.opening.hand.map(row => row.card.instanceId);
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const board = fillers.slice(0, 3).reduce((route, id, index) =>
    prepareCard(route, id, fieldMonster(index + 1)), opened);
  const zone = { zone: 'extraMonster', slot: 0, controller: 'self', face: 'up',
    position: 'attack', occurrenceId: 'occurrence:extra-placement' } as const;
  const regular = board.state.cards.filter(card => card.location.zone === 'deck');
  const extra = board.state.cards.find(card => card.location.zone === 'extra'
    && card.identity.kind === 'known' && card.identity.konamiId === 90101)!;
  for (const mixed of [false, true]) {
    const selector: Selector = { side: 'actor', zones: ['deck', 'extra'],
      konamiIds: mixed ? [90006, 90101] : [90006] };
    const summon = clause('summon', { kind: 'summon', method: 'special', selector },
      { phase: 'resolution', choices: [{ ...selectorChoice('cards', selector), minimum: 2, maximum: 2 }] });
    const effect = definition([summon], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract(process(summon.key)) });
    const route = withEffects(board, effect);
    const operations = [regular[0], mixed ? extra : regular[1]].map((card, index) => ({
      kind: 'summon', method: 'special', card: at(card), materials: [],
      to: index === 1 && mixed ? zone : {
        ...fieldMonster(4), occurrenceId: `occurrence:main-placement-${index}` as const,
      },
    } as const));
    const outcome = applyOperations(route.state, operations, {
      nodeId: 'node:summon-pair', actor: 'self', catalog: route.catalog, evaluator: '7',
    });
    expect(outcome.ok).toBe(mixed);
    verify(route, runActivation(route, source, effect), outcome.ok ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, outcome.ok ? 'can' : 'cannot');
  }
});

it('[P25] checks the underlying movement for Deck draws, top banishes and Special Summons', () => {
  const deck: Selector = { side: 'actor', zones: ['deck'] };
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90006]);
  const source = ready.opening.hand[0].card.instanceId;
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const top = opened.state.cards.find(card => card.location.zone === 'deck')!;
  const outcome = { kind: 'specified', instanceId: top.instanceId } as const;
  const cases = [
    [drawOne, { kind: 'draw', player: 'self', results: [outcome] }],
    [clause('banish', { kind: 'banishTop', count: 1 }, { phase: 'resolution' }),
      { kind: 'banishTop', player: 'self', results: [outcome], face: 'up' }],
    [summon('summon', deck), { kind: 'summon', method: 'special', card: at(top),
      to: fieldMonster(1), materials: [] }],
  ] as const;
  for (const [entry, operation] of cases) {
    const effect = definition([entry], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract(process(entry.key)) });
    for (const prohibited of [false, true]) {
      const route = withEffects(withRestriction(opened, source, deck, 'move', prohibited), effect);
      const applied = applyOperations(route.state, [operation], {
        catalog: route.catalog, actor: 'self', nodeId: 'node:operation-witness', evaluator: '7',
      });
      expect(applied.ok).toBe(!prohibited);
      if (prohibited) expect(applied).toMatchObject({
        diagnostic: { code: 'restriction-violated' },
      });
      verify(route, runActivation(route, source, effect), prohibited ? '条件を満たさない' : '合法');
      verifyQuery(route, source, effect, prohibited ? 'cannot' : 'can');
    }
  }
});

it('[P25] checks summon materials, monster type and the destination left after materials move', () => {
  const deck: Selector = { side: 'actor', zones: ['deck', 'extra'] };
  const ownField = { side: 'actor', zones: ['monster'], relation: 'effectSource' } as const;
  const material = selectorChoice('material', ownField);
  for (const [cid, filled, takesMaterial, hasMaterial, legal] of [
    [90006, true, true, true, true], [90006, true, false, true, false],
    [90006, false, true, false, false], [90002, false, false, true, false],
  ] as const) {
    const ready = scene([90001, 90002, 90003, 90004, 90008], [cid]);
    const [source, ...fillers] = ready.opening.hand.map(row => row.card.instanceId);
    const opened = confirm(ready, inspectAction(ready, normal, question =>
      question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
    const board = filled ? fillers.reduce((route, id, index) =>
      prepareCard(route, id, fieldMonster(index + 1)), opened) : opened;
    const choice = hasMaterial ? material : { ...material, selector: { ...ownField, konamiIds: [90007] } };
    const action = clause('summon', { kind: 'summon', method: 'special',
      selector: { ...deck, konamiIds: [cid] },
      ...(takesMaterial && { materials: { choiceKey: choice.key, to: 'graveyard' } }) },
    { phase: 'resolution', choices: takesMaterial ? [choice] : [] });
    const effect = definition([action], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract(process('summon')) });
    const route = withEffects(board, effect);
    const attempt = runActivation(route, source, effect);
    expect(attempt.direct.ok ? attempt.direct.judgment?.status : attempt.direct.status,
      JSON.stringify({ cid, filled, takesMaterial, hasMaterial })).toBe(
      legal ? '合法' : '条件を満たさない');
    verify(route, attempt, legal ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
    if (!hasMaterial) continue;
    const summoned = route.state.cards.find(card => card.location.zone === 'deck')!;
    const sourceCard = route.state.cards.find(card => card.instanceId === source)!;
    const to = { ...sourceCard.location, occurrenceId: 'occurrence:summoned' } as const;
    if (to.zone !== 'monster') throw Error('Expected the opener on the field');
    const materialMove = { card: at(sourceCard), to: { zone: 'graveyard', player: 'self' } } as const;
    expect(applyOperations(route.state, [{
      kind: 'summon', method: 'special', card: at(summoned), to,
      materials: takesMaterial ? [materialMove] : [],
    }], { catalog: route.catalog, actor: 'self', nodeId: 'node:summon-check', evaluator: '7' }).ok)
      .toBe(legal);
  }
});

it('[P25] refuses a Set with no legal Spell & Trap Zone', () => {
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90002, 90003]);
  const [source, target] = ready.opening.hand.map(row => row.card.instanceId);
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const occupants = opened.state.cards.filter(card => ![source, target].includes(card.instanceId));
  const filled = occupants.reduce((route, card, index) =>
    prepareCard(route, card.instanceId, fieldSpellTrap(index, 'down')), opened);
  const action = clause('set', { kind: 'move', selector: { side: 'actor', zones: ['hand'] },
    to: 'spellTrap', destinationFace: 'down', reason: 'place', cause: 'effect' },
  { phase: 'resolution' });
  const effect = definition([action], { timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: contract(process('set')) });
  for (const board of [opened, filled]) {
    const route = withEffects(board, effect);
    const legal = board === opened;
    verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
    const card = route.state.cards.find(row => row.instanceId === target)!;
    expect(applyOperations(route.state, [{ kind: 'move', card: at(card),
      to: { ...fieldSpellTrap(0, 'down'), occurrenceId: 'occurrence:placed' },
      reason: 'place', cause: 'effect',
    }], { catalog: route.catalog, actor: 'self', nodeId: 'node:set-check', evaluator: '7' }).ok)
      .toBe(legal);
  }
});

it('[P25] pins shared and independent activation choices for distinct processes', () => {
  const ownGrave = { side: 'actor', zones: ['graveyard'] } as const;
  const target = { ...selectorChoice('first', ownGrave), kind: 'targets' } as const;
  const choice = clause('target', { kind: 'choose' }, { choices: [target] });
  const otherChoice = clause('other', { kind: 'choose' },
    { choices: [{ ...target, key: 'second' }] });
  const banish = (key: string, subjectChoice: string) =>
    clause(key, { kind: 'move', selector: ownGrave, to: 'banished', reason: 'banish',
      cause: 'effect', destinationFace: 'up' }, { phase: 'resolution', subjectChoice });
  const ready = scene([90001, 90006, 90007, 90003, 90004], []);
  const [source, first, second] = ready.opening.hand.map(row => row.card.instanceId);
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const open = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const board = prepareCard(prepareCard(open, first, graveyard), second, graveyard);
  for (const shared of [true, false]) {
    const effect = definition([choice, ...shared ? [] : [otherChoice], banish('banish-first', 'first'),
      banish('banish-second', shared ? 'first' : 'second')], {
      timing: { opportunity: 'response', phases: ['main1'] }, activationContract: contract({
        kind: 'distinctProcesses', at: 'afterCosts', clauseKeys: ['banish-first', 'banish-second'],
      }),
    });
    const route = withEffects(board, effect);
    for (const next of shared ? [first] : [first, second]) {
      const rows = shared ? [[choice.key, 'first', first]] as const
        : [[choice.key, 'first', first], [otherChoice.key, 'second', next]] as const;
      const attempt = runActivation(route, source, effect,
        question => question.kind === 'targets' ? select(question.choiceKey === 'second' ? next : first)
          : undefined,
        rows.map(([clauseKey, choiceKey, id]) => ({
          clauseKey, phase: 'activation', status: 'applied', operations: [],
          choices: [{ choiceKey, kind: 'targets', cards: [id] }],
        })));
      verify(route, attempt, next === second ? '合法' : '条件を満たさない');
    }
    verifyQuery(route, source, effect, shared ? 'cannot' : 'can');
  }
});

it('[P25] follows a recorded hand choice after it pays the discard cost', () => {
  const hand: Selector = { side: 'actor', zones: ['hand'], konamiIds: [90006] };
  const grave: Selector = { side: 'actor', zones: ['graveyard'] };
  const payment = selectorChoice('paid-card', hand);
  const pay = clause('pay', { kind: 'move', selector: hand, to: 'graveyard', reason: 'discard',
    cause: 'cost' }, { choices: [payment] });
  const retrieve = clause('retrieve', { kind: 'move', selector: grave, to: 'hand', reason: 'addToHand',
    cause: 'effect' }, { phase: 'resolution', subjectChoice: payment.key });
  const ready = scene([90001, 90006, 90006, 90003, 90004], []);
  const [source, paid, other] = ready.opening.hand.map(row => row.card.instanceId);
  const board = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const effect = definition([pay, retrieve], { timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: contract({ ...process('retrieve'), at: 'afterCosts',
      binding: { kind: 'payment', clauseKey: pay.key } }) });
  const route = withEffects(board, effect);
  for (const id of [paid, other]) {
    const card = route.state.cards.find(row => row.instanceId === id)!;
    const attempt = runActivation(route, source, effect,
      question => question.kind === 'cards' ? select(id) : undefined, [{
        clauseKey: pay.key, phase: 'activation', status: 'applied',
        choices: [{ choiceKey: payment.key, kind: 'cards', cards: [id] }],
        operations: [{ kind: 'move', card: at(card), reason: 'discard', cause: 'cost',
          to: { zone: 'graveyard', player: 'self' } }],
      }]);
    verify(route, attempt, '合法');
  }
  verifyQuery(route, source, effect, 'can');
  const targetChoice = { ...selectorChoice('retrieve-target', hand), kind: 'targets' } as const;
  const target = clause('target', { kind: 'choose' }, { choices: [targetChoice] });
  const exact = { ...effect, clauses: [target, pay, { ...retrieve, subjectChoice: targetChoice.key }] };
  const selected = withEffects(board, exact);
  for (const id of [paid, other]) {
    const card = selected.state.cards.find(row => row.instanceId === paid)!;
    const attempt = runActivation(selected, source, exact, question => {
      if (question.kind === 'targets') return select(id);
      if (question.kind === 'cards') return select(paid);
    }, [{
      clauseKey: target.key, phase: 'activation', status: 'applied', operations: [],
      choices: [{ choiceKey: targetChoice.key, kind: 'targets', cards: [id] }],
    }, {
      clauseKey: pay.key, phase: 'activation', status: 'applied',
      choices: [{ choiceKey: payment.key, kind: 'cards', cards: [paid] }],
      operations: [{ kind: 'move', card: at(card), reason: 'discard', cause: 'cost',
        to: { zone: 'graveyard', player: 'self' } }],
    }]);
    verify(selected, attempt, id === paid ? '合法' : '条件を満たさない');
  }
  verifyQuery(selected, source, exact, 'can');
});

it('[P25] uses T89 identity and name bounds for unnamed draw slots', () => {
  const selector = { side: 'actor', zones: ['hand'], konamiIds: [90006] } as const;
  const aOrB = { ...selector, konamiIds: [90006, 90007] };
  const broad = { side: 'actor', zones: ['hand'] } as const;
  const search = clause('send', { kind: 'move', selector, to: 'graveyard',
    reason: 'send', cause: 'effect' }, { phase: 'resolution' });
  const cases = [
    { deck: [90006, 90007], draws: 2, rule: process('send'), legal: true, forbidsB: true },
    { deck: [90006, 90007], draws: 2,
      rule: { kind: 'distinctProcesses', clauseKeys: ['send'] }, legal: true },
    { deck: [90006, 90007], draws: 1,
      rule: { kind: 'distinctNames', selector: aOrB, minimum: 1 }, legal: true },
    { deck: [90006, 90006, 90007], draws: 2,
      rule: { kind: 'distinctNames', selector, minimum: 2 }, legal: false },
  ] satisfies { deck: number[]; draws: number; rule: ActivationRequirement; legal: boolean;
    forbidsB?: boolean }[];
  for (const { deck, draws, rule, legal, forbidsB } of cases) {
    const ready = scene([90001, 90002, 90003, 90004, 90008], deck);
    const [source, ...fillers] = ready.opening.hand.map(row => row.card.instanceId);
    const opened = confirm(ready, inspectAction(ready, normal, question =>
      question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
    const cleared = fillers.reduce((route, id) => prepareCard(route, id,
      { zone: 'graveyard', player: 'self' }), opened);
    const ids = ready.opening.remaining.main.map(row => row.instanceId);
    const state = valueOf(applyOperations(cleared.state, [{ kind: 'draw', player: 'self',
      results: Array.from({ length: draws }, (_, index) =>
        ({ kind: 'unknown', resultId: `instance:identity-draw-${index}`, candidates: ids })),
    }], { nodeId: 'node:identity-draw', catalog: cleared.catalog, evaluator: '7' }));
    const forbidden = forbidsB ? { ...broad, konamiIds: [90007] } : broad;
    const censored = withRestriction({ ...cleared, state }, source, forbidden, 'move', true);
    const [ban] = censored.state.restrictions;
    const restricted = { ...censored, state: { ...censored.state, restrictions: [{
      ...ban, definition: { ...ban.definition, exceptAny: forbidsB ? undefined : [selector] },
    }] } };
    const effect = definition([search], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract(rule) });
    const route = withEffects(restricted, effect);
    verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
  }
});

it('[P25] settles disjoint retired references without following a card into the Deck', () => {
  const ownHand = { side: 'actor', zones: ['hand'], relation: 'effectSource' } as const;
  const ownDeck = { ...ownHand, zones: ['deck'] } as const;
  const otherCard = { side: 'actor', zones: ['deck'], konamiIds: [90006] } as const;
  const ready = scene([90001, 90008, 90002, 90003, 90004], [90001, 90001, 90006]);
  const [anchor, opener] = ready.opening.hand.map(row => row.card.instanceId);
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(opener)).draft);
  const candidates = opened.state.cards.flatMap(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === 90001 ? [card.instanceId] : []);
  const source = 'instance:retired-disjoint';
  const draw = valueOf(applyOperations(opened.state, [
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: source, candidates }] },
  ], { nodeId: 'node:retired-draw', catalog: opened.catalog, evaluator: '7' }));
  expect(draw.cards.find(row => row.instanceId === source)?.possibleInstances?.actual)
    .toEqual(expect.arrayContaining(candidates));
  const board = withRestriction({ ...opened, state: draw }, anchor, ownDeck, 'move', true);
  const pay = clause('return-source', { kind: 'move', selector: ownHand, to: 'deck',
    cause: 'cost', reason: 'return' });
  for (const [selector, rule, legal] of [
    [ownDeck, { kind: 'unrestricted', clauseKey: 'search' }, true],
    [otherCard, { kind: 'unrestricted', clauseKey: 'search' }, true],
    [otherCard, process('search'), true],
    [otherCard, { ...process('search'), binding: { kind: 'payment', clauseKey: pay.key } }, false],
  ] as const) {
    const effect = definition([pay, findInDeck(selector)], {
      timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract({ ...rule, at: 'afterCosts' }),
    });
    const route = withEffects(board, effect);
    const card = route.state.cards.find(row => row.instanceId === source)!;
    const attempt = runActivation(route, source, effect,
      question => question.kind === 'operand' ? select(source) : undefined, [{
        clauseKey: pay.key, phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: at(card), to: { zone: 'deck', player: 'self' },
          reason: 'return', cause: 'cost' }],
      }]);
    verify(route, attempt, legal ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
  }
});

it('[P25] verifies fixed post-cost refusals and the optional discard witness', () => {
  const ready = scene([90001, 90006, 90007, 90003, 90004], []);
  const [source, payment] = ready.opening.hand.map(row => row.card.instanceId);
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const search = definition([findInDeck(namedDeckCard)], {
    timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: contract({ ...process('search'), at: 'afterCosts' }),
  });
  const empty = withEffects(opened, search);
  verify(empty, runActivation(empty, source, search), '条件を満たさない');
  verifyQuery(empty, source, search, 'cannot');
  const hand = { ...namedDeckCard, zones: ['hand'] } as const;
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const pay = clause('pay', { kind: 'move', selector: hand, to: 'graveyard',
    reason: 'discard', cause: 'cost' }, { isMandatory: false });
  const effect = definition([pay], { timing: search.timing,
    activationContract: contract({ ...present({ ...hand, zones: ['graveyard'] }), at: 'afterCosts' }) });
  const route = withEffects(opened, effect);
  const card = route.state.cards.find(row => row.instanceId === payment)!;
  const attempt = runActivation(route, source, effect,
    question => question.kind === 'operand' ? select(payment) : undefined, [{
      clauseKey: pay.key, phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', card: at(card), to: graveyard, cause: 'cost', reason: 'discard' }],
    }]);
  verify(route, attempt, '合法');
  verifyQuery(route, source, effect, 'can');
});

it('[P25] tries the known source name and applies its declared restriction', () => {
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90001, 90006]);
  const source = ready.opening.hand[0].card.instanceId;
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const choice = { kind: 'declareName', key: 'name', selector: { relation: 'effectSource' } } as const;
  const declare = clause('declare', { kind: 'declareName' }, { choices: [choice] });
  const deck = { side: 'actor', zones: ['deck'], relation: 'declaredName' } as const;
  const search = findInDeck(deck);
  for (const kind of ['process', 'unrestricted'] as const) {
    const effect = definition([declare, search], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract({ kind, clauseKey: search.key }) });
    for (const prohibited of [false, true]) {
      const route = withEffects(withRestriction(opened, source, { ...deck,
        relation: undefined, konamiIds: [90001] }, 'move', prohibited), effect);
      const before = structuredClone(route.state);
      const attempt = {
        before,
        direct: applyNode(route.state, directActivation(route.state, source, effect, 'self', [{
          clauseKey: declare.key, phase: 'activation', status: 'applied',
          choices: [{ kind: 'declareName', choiceKey: choice.key, konamiId: 90001 }],
          operations: [{ kind: 'declareName', player: 'self', historyKey: choice.key, konamiId: 90001 }],
        }]), route.catalog),
        composed: commitMoveDraft(route, activationDraft(route, source, 'self',
          question => question.kind === 'declareName' ? { kind: 'name', konamiId: 90001 } : undefined)),
      };
      verify(route, attempt, prohibited ? '条件を満たさない' : '合法');
      verifyQuery(route, source, effect, prohibited ? 'cannot' : 'can');
    }
  }
});

it('[P25] reports the unread passage even when an irrelevant test reads an unnamed draw', () => {
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90006, 90007]);
  const source = ready.opening.hand[0].card.instanceId;
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const ids = ready.opening.remaining.main.map(card => card.instanceId);
  const state = valueOf(applyOperations(opened.state, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: 'instance:irrelevant-draw', candidates: ids }],
  }], { nodeId: 'node:irrelevant-draw', catalog: opened.catalog, evaluator: '7' }));
  const sourceText = '発動に関わる未確認の一節';
  const unsupported = { kind: 'condition', condition: {
    kind: 'unsupported', sourceText, evidenceId: 'unread',
  } } as const;
  const effect = definition([], { timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: contract({ kind: 'if',
      test: present({ side: 'actor', zones: ['hand'], konamiIds: [90006] }),
      then: unsupported, otherwise: unsupported }) });
  const route = withEffects({ ...opened, state }, effect);
  const attempt = runActivation(route, source, effect);
  verify(route, attempt, '自動判定未対応');
  expect(attempt.direct).toMatchObject({ judgment: { finding: {
    reason: expect.stringContaining(sourceText),
  } } });
  const card = route.state.cards.find(row => row.instanceId === source)!;
  expect(queryResponseEligibility(route.state, route.state.window!, reference(effect),
    route.catalog, { player: 'self', source: at(card) })).toMatchObject({
    kind: 'undecidable', reason: expect.stringContaining(sourceText),
  });
  const numeric = withEffects(opened, { ...effect,
    activationContract: contract(present({ ...namedDeckCard, konamiIds: [90002] })) });
  const catalog = { ...numeric.catalog, cards: numeric.catalog.cards.map(row =>
    row.konamiId === 90001 ? { ...row, name: '90001' } : row) };
  const refusal = applyNode(numeric.state,
    directActivation(numeric.state, source, effect), catalog);
  expect(refusal).toMatchObject({ ok: false, diagnostic: { reason: expect.stringContaining('「90001」') } });
});

it('[P25] reports the missing Level of a potentially distinct name', () => {
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90006, 90006, 90007]);
  const source = ready.opening.hand[0].card.instanceId;
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const effect = definition([], { timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: contract({ kind: 'distinctNames', minimum: 2,
      selector: { side: 'actor', zones: ['deck'], maxLevel: 5 } }) });
  const session = withEffects(opened, effect);
  const route = { ...session, catalog: { ...session.catalog, cards: session.catalog.cards.map(card => {
    if (card.konamiId === 90006) return { ...card, attributes: { ...card.attributes, level: 5 } };
    if (card.konamiId === 90007) return { ...card, attributes: { ...card.attributes, level: undefined } };
    return card;
  }) } };
  const attempt = runActivation(route, source, effect);
  verify(route, attempt, '情報不足');
  expect(attempt.direct).toMatchObject({ judgment: { finding: {
    code: 'selector-fact-unknown', factKey: 'level', reason: expect.stringContaining('最上級'),
  } } });
  verifyQuery(route, source, effect, 'undecidable');
});

it('[P25] uses T89 membership and Main Deck origin for an explicitly bound payment', () => {
  const hand = { side: 'actor', zones: ['hand'] } as const;
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const pay = clause('pay', { kind: 'move', selector: hand, to: 'graveyard', reason: 'discard',
    cause: 'cost' }, { choices: [selectorChoice('paid', hand)] });
  const binding = { kind: 'payment', clauseKey: pay.key } as const;
  const ready = scene([90001, 90002, 90003, 90004, 90008], [90006, 90007]);
  const { ready: partial, source: partialSource } = namedSearchScene([], 'minimum', {});
  const source = ready.opening.hand[0].card.instanceId;
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  const spell = partial.opening.hand[2].card.instanceId;
  const partialOpened = confirm(partial, inspectAction(partial,
    { kind: 'procedure', procedure: 'spellTrapSet' }, question =>
      question.kind === 'slot' ? select('spellTrap/self/0') : select(spell)).draft);
  for (const [board, actorSource, mainDeckOrigin] of [
    [opened, source, false], [partialOpened, partialSource, true],
  ] as const) {
    const ids = board.state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
    const results = ids.map((_, index) => ({ kind: 'unknown', resultId: `instance:bound-draw-${index}`,
      candidates: ids }) as const);
    const state = valueOf(applyOperations(board.state, [{ kind: 'draw', player: 'self', results }],
      { nodeId: 'node:bound-draw', evaluator: '7', catalog: board.catalog }));
    const paid = mainDeckOrigin ? results[0].resultId
      : state.identitySources!.find(row => row.identity.kind === 'known'
        && row.identity.konamiId === 90006)!.instanceId;
    const selector: Selector = mainDeckOrigin
      ? { ...hand, zones: ['graveyard'], attributes: { monsterTypes: ['link'] } }
      : { ...hand, konamiIds: [90006] };
    const banish = clause('banish', { kind: 'move', selector, to: 'banished',
      destinationFace: 'up', cause: 'effect', reason: 'banish' }, { phase: 'resolution' });
    const effect = definition([pay, banish], { timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract({ ...process('banish'), binding,
        at: mainDeckOrigin ? 'afterCosts' : 'beforeCosts' }) });
    const route = withEffects({ ...board, state }, effect);
    const attempt = runActivation(route, actorSource, effect,
      question => question.kind === 'cards' ? select(paid) : undefined, [{
        clauseKey: pay.key, phase: 'activation', status: 'applied',
        choices: [{ choiceKey: 'paid', kind: 'cards', cards: [paid] }],
        operations: [{ kind: 'move', card: { instanceId: paid, location: { zone: 'hand', player: 'self' } },
          to: graveyard, cause: 'cost', reason: 'discard' }],
      }]);
    verify(route, attempt, mainDeckOrigin ? '条件を満たさない' : '合法');
    verifyQuery(route, actorSource, effect, mainDeckOrigin ? 'undecidable' : 'can');
  }
});

it('[P25.OptionalSummonBan] refuses the reveal effect under an existing summon ban and preserves an activation when link two introduces the ban', () => {
  const deck: Selector = { side: 'actor', zones: ['deck'] };
  const effect = definition([
    clause('reveal', { kind: 'reveal', selector: deck }, { phase: 'resolution', choices: [
      { ...selectorChoice('top', deck), minimum: 5, maximum: 5 },
    ] }),
    { ...summon('special', namedDeckCard), isMandatory: false, requiresApplied: 'reveal',
      choices: [selectorChoice('summon', namedDeckCard)] },
    clause('return', { kind: 'shuffle', ruleDeck: 'actor' },
      { phase: 'resolution', requiresApplied: 'reveal' }),
  ], { timing: { opportunity: 'trigger', phases: ['main1'] }, activationContract: contract({
    kind: 'all', requirements: [process('reveal'), { kind: 'unrestricted', clauseKey: 'special' }],
  }) });
  const destroyer = definition([destroy('destroy', {
    side: 'actor', zones: ['monster'], konamiIds: [effect.konamiId],
  })], { konamiId: 90007 });
  const restriction: RestrictionDefinition = { key: 'summon-ban', action: 'summon',
    forbidden: namedDeckCard, affectedSide: 'other', starts: 'application', duration: 'endOfTurn' };
  const response = definition([clause('ban', { kind: 'restrict', restriction }, {
    phase: 'resolution',
  })], { konamiId: 90008, timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const base = withEffects(scene([90001, 90007, 90008, 90003, 90004],
    [90006, 90007, 90007, 90008, 90008]), effect, destroyer, response);
  const [source, destroyerId, opponent] = base.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(prepareCard(base, source, fieldMonster(0)),
    destroyerId, fieldMonster(1)), opponent, fieldMonster(0, 'opponent'));
  const first = confirm(ready, activationDraft(ready, destroyerId));
  const trigger = orderTriggers(first, inspectAction(first, resolution, question =>
    question.kind === 'operand' ? select(source) : undefined), source);
  expect(trigger.state.cards.find(card => card.instanceId === source)?.location.zone).toBe('graveyard');
  expect(trigger.state.players.self.remainingDeckCount).toBe(5);
  const banned = withRestriction(trigger, source, namedDeckCard, 'summon', true);
  verify(banned, runActivation(banned, source, effect), '条件を満たさない');
  const allowed = runActivation(trigger, source, effect);
  verify(trigger, allowed, '合法');
  if (allowed.composed.kind !== 'complete') throw Error('Expected the trigger to activate');
  const active = allowed.composed.session;
  expect(active.state.restrictions).toEqual([]);
  const reply = confirm(active, activationDraft(active, opponent, 'opponent'));
  expect(reply.state.chain?.links[1].link.number).toBe(2);
  expect(reply.state.restrictions).toEqual([]);
  const withBan = confirm(reply, inspectAction(reply, resolution).draft);
  expect(withBan.state.restrictions[0]).toMatchObject({ player: 'self', definition: restriction });
  const records = withBan.nodes.slice(trigger.nodes.length);
  expect(records[0].historical.judgment.status).toBe('合法');
  let direct = trigger.state;
  for (const [index, { executable }] of records.entries()) {
    const result = applyNode(direct, executable, trigger.catalog);
    if (index === 0) expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    direct = valueOf(result);
  }
  expect(direct).toEqual(withBan.state);
});

it('[P26.BanishActivationMinimum] requires all three deck cards for an optional activation', () => {
  const effect = definition([clause('banish', { kind: 'banishTop', count: 3 },
    { phase: 'resolution' })], {
    timing: { phases: ['main1'], opportunity: 'trigger' },
    activationContract: contract(process('banish')),
  });
  for (let count = 0; count <= 3; count++) {
    const { route, source } = openRequiredTrigger(effect, Array<number>(count).fill(90008), count === 3);
    verify(route, runActivation(route, source, effect), count === 3 ? '合法' : '条件を満たさない');
  }
});

it('[P26.PairedSummonActivation] requires distinct witnesses and room for both summons', () => {
  const first = { ...namedDeckCard, konamiIds: [90006, 90008] };
  const second = { ...namedDeckCard, konamiIds: [90007, 90008] };
  const effect = definition([summon('first', first), summon('second', second)], {
    activationContract: contract({ kind: 'all', requirements: [
      { kind: 'distinctProcesses', clauseKeys: ['first', 'second'] },
      { kind: 'freeMonsterZones', side: 'actor', minimum: 2 },
    ] }),
  });
  for (const deck of [[], [90006], [90007], [90008], [90006, 90007]]) {
    const { ready, source } = namedSearchScene(deck);
    const route = withEffects(ready, effect);
    verify(route, runActivation(route, source, effect), deck.length > 1 ? '合法' : '条件を満たさない');
    if (deck.length > 1) {
      const filled = route.opening.hand.slice(1, 4).reduce((board, entry, index) =>
        prepareCard(board, entry.card.instanceId, fieldMonster(index + 1)), route);
      verify(filled, runActivation(filled, source, effect), '条件を満たさない');
    }
  }
});

it('[P21.DeckMinimum] assigns two search operands and a third distinct operand in the composer, direct commit and query', () => {
  const findTwo = { ...selectorChoice('two', namedDeckCard), minimum: 2, maximum: 2 };
  const choose = clause('choose', { kind: 'choose' }, { phase: 'resolution', choices: [findTwo] });
  const first = { ...findInDeck(namedDeckCard), key: 'first', choices: [], subjectChoice: findTwo.key };
  const second = { ...findInDeck({ side: 'actor', zones: ['deck'] }), key: 'second',
    choices: [selectorChoice('third', namedDeckCard)] };
  const effect = definition([choose, first, second], {
    timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: contract({ kind: 'distinctProcesses', clauseKeys: ['first', 'second'] }),
  });
  for (const deck of [[90006, 90006], [90006, 90006, 90007], [90006, 90006, 90006]]) {
    const ready = withEffects(scene([90001, 90002, 90003, 90004, 90007], deck), effect);
    const source = ready.opening.hand[0].card.instanceId;
    const route = confirm(ready, inspectAction(ready, normal, question =>
      question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
    const legal = deck.every(cid => cid === 90006) && deck.length === 3;
    verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
    const actorCard = route.state.cards.find(card => card.instanceId === source)!;
    expect(queryResponseEligibility(route.state, route.state.window!, reference(effect),
      route.catalog, { player: 'self', source: at(actorCard) })).toMatchObject(legal
      ? { kind: 'can' } : { kind: 'cannot', code: 'activation-applicability-unmet' });
  }
});

it('[P21] counts distinct unnamed hand slots without using any original twice', () => {
  const hand: Selector = { side: 'actor', zones: ['hand'] };
  for (const [count, selector, legal] of [
    [1, hand, false], [2, hand, true], [2, { ...hand, konamiIds: [90006] }, false],
  ] as const) {
    const discard = (key: string) => clause(key, {
      kind: 'move', selector, to: 'graveyard', reason: 'discard', cause: 'effect',
    }, { phase: 'resolution' });
    const effect = definition([discard('first'), discard('second')], {
      timing: { opportunity: 'response', phases: ['main1'] },
      activationContract: contract({ kind: 'distinctProcesses', clauseKeys: ['first', 'second'] }),
    });
    const ready = withEffects(scene([90001, 90002, 90003, 90004, 90007],
      [90006, 90007, 90008]), effect);
    const [source, ...fillers] = ready.opening.hand.map(row => row.card.instanceId);
    const emptyHand = fillers.reduce((route, id) =>
      prepareCard(route, id, { zone: 'graveyard', player: 'self' }), ready);
    const candidates = ready.opening.remaining.main.map(card => card.instanceId);
    const state = valueOf(applyOperations(emptyHand.state, [{
      kind: 'draw', player: 'self',
      results: Array.from({ length: count }, (_, index) => ({
        kind: 'unknown', resultId: `instance:unnamed-${index}`, candidates,
      })),
    }], { nodeId: 'node:unnamed-draws', catalog: ready.catalog, evaluator: '7' }));
    const withDraws = { ...emptyHand, state };
    const route = confirm(withDraws, inspectAction(withDraws, normal, question =>
      question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
    const drawn = route.state.cards.filter(card => card.location.zone === 'hand');
    expect(drawn).toHaveLength(count);
    for (const card of drawn) {
      expect(card.identity).toMatchObject({
        kind: 'unresolved', candidates: expect.arrayContaining(candidates),
      });
    }
    verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
    const actorCard = route.state.cards.find(card => card.instanceId === source)!;
    expect(queryResponseEligibility(route.state, route.state.window!, reference(effect),
      route.catalog, { player: 'self', source: at(actorCard) })).toMatchObject(legal
      ? { kind: 'can' } : { kind: 'cannot', code: 'activation-applicability-unmet' });
  }
});

it('[P26.DistinctSearchActivation] compares selected targets with the number of different names', () => {
  const destroyable: Selector = { side: 'actor', zones: ['monster'] };
  const search: Selector = { ...namedDeckCard, konamiIds: [90006, 90008] };
  const effect = definition([clause('targets', { kind: 'choose' }, {
    choices: [{ ...selectorChoice('cards', destroyable), kind: 'targets', maximum: 2 }],
  }), destroy('destroy', destroyable), findInDeck(search)], {
    activationContract: contract({ kind: 'distinctNames', selector: search,
      minimum: { kind: 'target', clauseKey: 'targets', choiceKey: 'cards' } }),
  });
  for (const deck of [[], [90006], [90006, 90006], [90006, 90008]]) {
    const { ready, source } = namedSearchScene(deck);
    const other = ready.opening.hand[1].card.instanceId;
    const route = withEffects(prepareCard(ready, other, fieldMonster(1)), effect);
    for (const cards of [[other], [source, other]]) {
      verify(route, runActivation(route, source, effect, question =>
        question.kind === 'targets' ? select(...cards) : undefined, [{
        clauseKey: 'targets', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'targets', choiceKey: 'cards', cards }],
      }]), new Set(deck).size >= cards.length ? '合法' : '条件を満たさない');
    }
  }
});

it('[P26.DelayedEffect] leaves later candidates out of the current activation contract', () => {
  const later: Selector = { side: 'actor', zones: ['deck'], konamiIds: [90007] };
  const effect = definition([findInDeck(later)], {
    timing: { phases: ['main1'], opportunity: 'trigger' }, activationContract: contract({ kind: 'none' }),
  });
  for (const remaining of [[], [90007], [90008], [90007, 90008]]) {
    const { route, source } = openRequiredTrigger(effect, remaining);
    verify(route, runActivation(route, source, effect), '合法');
  }
});

it('finds a legal response after an illegal option, and distinguishes proven refusal from incomplete trials', () => {
  const ownedField: Selector = { side: 'actor', zones: ['monster'] };
  const declaration = clause('mode', { kind: 'choose' }, { choices: [{
    kind: 'option', key: 'mode', optionKeys: ['first', 'second'],
    optionLabels: { first: 'first', second: 'second' },
  }] });
  const opener = definition([]);
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), opener);
  const source = base.opening.hand[0].card.instanceId;
  const ready = prepareCard(base, source, fieldMonster(0));
  const active = confirm(ready, activationDraft(ready, source));
  const query = (requirement: ActivationRequirement) => {
    const response = definition([declaration], { konamiId: 90006,
      timing: { phases: ['main1'], opportunity: 'linkResponse' }, activationContract: contract(requirement),
    });
    const route = withEffects(active, opener, response);
    return queryResponseEligibility(route.state, route.state.window!, reference(response),
      route.catalog, { player: 'opponent' });
  };
  const option = { kind: 'option', clauseKey: 'mode', choiceKey: 'mode' } as const;
  expect(query({ ...option, options: { first: present(ownedField), second: { kind: 'none' } } }))
    .toMatchObject({ kind: 'can', facts: { clauses: [{
      clauseKey: 'mode', choices: [{ kind: 'option', optionKey: 'second' }],
    }] } });
  expect(query({ ...option, options: { first: present(ownedField),
    second: { kind: 'unsupported', reason: '適用範囲を確認できません。' },
  } })).toMatchObject({ kind: 'undecidable' });
  expect(query(present(ownedField))).toMatchObject({
    kind: 'cannot', code: 'activation-applicability-unmet',
  });
});

it('[P26.PairedSummonActivation] assigns distinct destinations across two simultaneous Set clauses', () => {
  const selector: Selector = { side: 'actor', zones: ['hand'], konamiIds: [90002, 90003] };
  const entries = ['first', 'second'].map(key => clause(key, { kind: 'move', selector,
    to: 'spellTrap', destinationFace: 'down', reason: 'place', cause: 'effect' }, { phase: 'resolution' }));
  const effect = definition(entries, { timing: { opportunity: 'response', phases: ['main1'] },
    activationContract: contract({ kind: 'distinctProcesses', clauseKeys: entries.map(row => row.key) }) });
  for (const free of [1, 2]) {
    const ready = withEffects(scene([90001, 90002, 90003, 90004, 90008], [90002, 90003, 90002, 90003]), effect);
    const [source, first, second] = ready.opening.hand.map(row => row.card.instanceId);
    const opened = confirm(ready, inspectAction(ready, normal, question =>
      question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
    const route = opened.state.cards.filter(card => card.location.zone === 'deck').slice(0, 5 - free)
      .reduce((board, card, slot) => prepareCard(board, card.instanceId, fieldSpellTrap(slot, 'down')), opened);
    const before = structuredClone(route.state);
    const slots = Array.from({ length: 5 }, (_, slot) => slot);
    const witnesses = slots.flatMap(a => slots.map(b => applyOperations(route.state,
      [first, second].map((id, i) => ({ kind: 'move', cause: 'effect', reason: 'place',
        card: at(route.state.cards.find(row => row.instanceId === id)!),
        to: { ...fieldSpellTrap(i ? b : a, 'down'), occurrenceId: `occurrence:set-${i}` } })),
      { catalog: route.catalog, actor: 'self', nodeId: 'node:two-sets', evaluator: '7' }).ok));
    expect(witnesses.filter(Boolean)).toHaveLength(free === 2 ? 2 : 0);
    verify(route, runActivation(route, source, effect), free === 2 ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, free === 2 ? 'can' : 'cannot');
    expect(route.state).toEqual(before);
  }
});

function responseScene(deck: number[], reserved: number[] = []) {
  const ready = scene([90001, 90002, 90003, 90004, 90008], deck, reserved);
  const source = ready.opening.hand[0].card.instanceId;
  const opened = confirm(ready, inspectAction(ready, normal, question =>
    question.kind === 'slot' ? select('monster/self/0') : select(source)).draft);
  return { opened, source };
}

const responseTiming = { opportunity: 'response', phases: ['main1'] } as const;

it('[P25] the permission scope and the move share the effectSource exception and missing Level', () => {
  const { opened, source } = responseScene([90006]);
  const operand = opened.state.cards.find(row => row.location.zone === 'deck')!;
  const deck: Selector = { side: 'actor', zones: ['deck'] };
  const target = { ...deck, konamiIds: [90006] };
  for (const [exception, level, expected] of [
    ['source', 5, '条件を満たさない'], ['source', 6, '合法'], ['name', 5, '合法'],
    ['source', undefined, '情報不足'],
  ] as const) {
    for (const kind of ['process', 'unrestricted'] as const) {
      const search = findInDeck(target);
      const effect = definition([search], { timing: responseTiming,
        activationContract: contract({ kind, clauseKey: search.key }) });
      const route = withEffects(withRestriction(opened, source, { ...deck, maxLevel: 5 }, 'move', true), effect);
      const [ban] = route.state.restrictions;
      const exceptAny: Selector[] = [exception === 'name' ? target
        : { side: 'actor', zones: ['deck', 'monster'], relation: 'effectSource' }];
      const board = { ...route, state: { ...route.state, restrictions: [{ ...ban, definition: {
        ...ban.definition, exceptAny } }] }, catalog: { ...route.catalog, cards: route.catalog.cards.map(row =>
          row.konamiId === 90006 ? { ...row, attributes: { ...row.attributes, level } } : row) } };
      const attempt = runActivation(board, source, effect);
      verify(board, attempt, expected);
      const move = applyOperations(board.state, [{ kind: 'move', card: at(operand),
        cause: 'effect', reason: 'addToHand', to: { zone: 'hand', player: 'self' } }],
      { actor: 'self', nodeId: 'node:move', evaluator: '7', catalog: board.catalog });
      expect(move.ok ? '合法' : move.status).toBe(expected);
      verifyQuery(board, source, effect, expected === '合法' ? 'can'
        : expected === '情報不足' ? 'undecidable' : 'cannot');
      if (expected === '情報不足') expect(attempt.direct).toMatchObject({
        judgment: { finding: { code: 'selector-fact-unknown', factKey: 'level', reason: expect.stringContaining('上級') } } });
    }
  }
});

it('[P25] an attachment uses the operation reservation even after the reserved card left the hand', () => {
  for (const reserved of [[], [1]]) {
    const { opened, source } = responseScene([], reserved);
    const material = opened.opening.hand[1].card.instanceId;
    const host = opened.state.cards.find(row => row.identity.kind === 'known' && row.identity.konamiId === 90103)!;
    const selector: Selector = { side: 'actor', zones: ['graveyard'], konamiIds: [90002] };
    const effect = definition([clause('attach', { kind: 'attach', selector }, { phase: 'resolution' })],
      { timing: responseTiming, activationContract: contract(process('attach')) });
    const field = fieldMonster(1);
    const route = withEffects(prepareCard(prepareCard(opened, material, { zone: 'graveyard', player: 'self' }),
      host.instanceId, field), effect);
    const op = applyOperations(route.state, [{ kind: 'attach', card: at(route.state.cards.find(row =>
      row.instanceId === material)!), host: { instanceId: host.instanceId, occurrenceId: field.occurrenceId } }],
    { actor: 'self', nodeId: 'node:attach', evaluator: '7', catalog: route.catalog });
    if (reserved.length) expect(op).toMatchObject({ ok: false, diagnostic: { code: 'reserved-summon-material' } });
    else expect(op.ok).toBe(true);
    verify(route, runActivation(route, source, effect), op.ok ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, op.ok ? 'can' : 'cannot');
  }
});

it('[P26.PairedSummonActivation] Q&A 18929 allocates separate materials across simultaneous summons', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const [first, second] = opened.state.cards.filter(row => row.location.zone === 'deck');
  const material = { side: 'actor', zones: ['monster'] } as const;
  const entries = [90006, 90007].map((id, index) => clause(String(index), { kind: 'summon',
    method: 'special', selector: { ...namedDeckCard, konamiIds: [id] },
    materials: { choiceKey: 'm' + index, to: 'graveyard' } },
  { phase: 'resolution', choices: [selectorChoice('m' + index, material)] }));
  const effect = definition(entries, { timing: responseTiming, activationContract:
    contract({ kind: 'processGroup', order: 'simultaneous', clauseKeys: ['0', '1'] }) });
  for (const count of [1, 2]) {
    const route = withEffects(count === 1 ? opened : prepareCard(opened,
      opened.opening.hand[1].card.instanceId, fieldMonster(1)), effect);
    const materials = route.state.cards.filter(row => row.location.zone === 'monster');
    const pairs = materials.flatMap(a => materials.map(b => applyOperations(route.state,
      [first, second].map((card, index) => ({ kind: 'summon', card: at(card), method: 'special',
        to: fieldMonster(index + 2), materials: [{ card: at(index ? b : a), to: { zone: 'graveyard', player: 'self' } }] })),
      { catalog: route.catalog, actor: 'self', nodeId: 'node:materials', evaluator: '7' }).ok));
    expect(pairs.filter(Boolean)).toHaveLength(count === 2 ? 2 : 0);
    verify(route, runActivation(route, source, effect), count === 2 ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, count === 2 ? 'can' : 'cannot');
  }
});

it('[P22] ordered clauses may use the preceding result while simultaneous clauses read the starting board', () => {
  const { opened, source } = responseScene([90006]);
  const get = findInDeck(namedDeckCard);
  const send = clause('discard', { kind: 'move', cause: 'effect', reason: 'discard', to: 'graveyard',
    selector: { side: 'actor', zones: ['hand'], konamiIds: [90006] } }, { phase: 'resolution' });
  for (const order of ['ordered', 'simultaneous'] as const) {
    const effect = definition([get, send], { timing: responseTiming, activationContract:
      contract({ kind: 'processGroup', order, clauseKeys: [get.key, send.key] }) });
    const route = withEffects(opened, effect);
    verify(route, runActivation(route, source, effect), order === 'ordered' ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, order === 'ordered' ? 'can' : 'cannot');
  }
});

it('[P21.DeckMinimum] two interchangeable copies proven among three unnamed draws can occupy two Set zones', () => {
  const { opened, source } = responseScene([90002, 90002, 90003]);
  const cleared = opened.opening.hand.slice(1).reduce((route, row) => prepareCard(route, row.card.instanceId,
    { zone: 'graveyard', player: 'self' }), opened);
  const candidates = cleared.state.cards.filter(row => row.location.zone === 'deck').map(row => row.instanceId);
  const state = valueOf(applyOperations(cleared.state, [{ kind: 'draw', player: 'self',
    results: candidates.map((_, i) => ({ kind: 'unknown', resultId: `instance:draw-${i}`, candidates })) }],
  { nodeId: 'node:draw', evaluator: '7', catalog: cleared.catalog }));
  const selector = { side: 'actor', zones: ['hand'], konamiIds: [90002] } as const;
  const set = clause('set', { kind: 'move', reason: 'place', cause: 'effect', selector, to: 'spellTrap',
    destinationFace: 'down' }, { phase: 'resolution',
    choices: [{ ...selectorChoice('pair', selector), minimum: 2, maximum: 2 }] });
  const effect = definition([set], { timing: responseTiming, activationContract: contract(process(set.key)) });
  const route = withEffects({ ...cleared, state }, effect);
  verify(route, runActivation(route, source, effect), '合法');
  verifyQuery(route, source, effect, 'can');
});

it('[P15.HandOnlyJointActivation] Q&A 22767 / 23611 accepts a return to the Extra Deck without requiring B', () => {
  const { opened, source } = responseScene([]);
  const target = opened.state.cards.find(row => row.location.zone === 'extra')!;
  const selector = { side: 'actor', zones: ['monster'], konamiIds: [90101] } as const;
  const back = clause('return', { kind: 'move', reason: 'return', cause: 'effect', selector, to: 'hand' },
    { phase: 'resolution' });
  const effect = definition([back, { ...findInDeck(namedDeckCard), requiresApplied: back.key }],
    { timing: responseTiming, activationContract: contract(process(back.key)) });
  const route = withEffects(prepareCard(opened, target.instanceId, fieldMonster(1)), effect);
  const card = route.state.cards.find(row => row.instanceId === target.instanceId)!;
  verify(route, runActivation(route, source, effect), '合法');
  verifyQuery(route, source, effect, 'can');
  const scratch = valueOf(applyOperations(route.state, [{ kind: 'move', reason: 'return', cause: 'effect',
    card: at(card), to: { zone: 'extra', player: 'self', face: 'down' } }],
  { catalog: route.catalog, actor: 'self', nodeId: 'node:extra', evaluator: '7' }));
  expect(scratch.cards.find(row => row.instanceId === target.instanceId)?.location)
    .toEqual({ zone: 'extra', player: 'self', face: 'down' });
  expect(scratch.cards.filter(row => row.location.zone === 'hand')).toEqual(
    route.state.cards.filter(row => row.location.zone === 'hand'));
});

it('reports the search limit when the only valid declaration follows the bounded query prefix', () => {
  const { opened, source } = responseScene([]);
  const keys = Array.from({ length: 300 }, (_, i) => String(i));
  const pick = clause('pick', { kind: 'choose' }, { choices: [{ kind: 'option', key: 'mode', optionKeys: keys,
    optionLabels: Object.fromEntries(keys.map(key => [key, key])) }] });
  const rule: ActivationRequirement = { kind: 'option', clauseKey: pick.key, choiceKey: 'mode',
    options: Object.fromEntries(keys.map(key => [key, key === keys.at(-1) ? { kind: 'none' } : present(opposingMonsters)])) };
  const effect = definition([pick], { timing: responseTiming, activationContract: contract(rule) });
  const route = withEffects(opened, effect);
  const before = structuredClone(route.state);
  const answer = queryResponseEligibility(route.state, route.state.window!, reference(effect),
    route.catalog, { player: 'self', source: at(route.state.cards.find(row => row.instanceId === source)!) });
  expect(answer).toMatchObject({ kind: 'undecidable', code: 'response-search-limit',
    reason: expect.stringContaining('組み合わせが多く') });
  const key = keys.at(-1)!;
  verify(route, runActivation(route, source, effect, question => question.kind === 'option' ? select(key) : undefined,
    [{ clauseKey: pick.key, phase: 'activation', status: 'applied', operations: [],
      choices: [{ kind: 'option', choiceKey: 'mode', optionKey: key }] }]), '合法');
  expect(route.state).toEqual(before);
});

it('assigns a zone vacated by another simultaneous summon and releases the former host materials', () => {
  const { opened, source } = responseScene([90006]);
  const remainingHand = opened.opening.hand.slice(1).map(row => row.card.instanceId);
  const field = remainingHand.reduce((route, id, index) => prepareCard(route, id, fieldMonster(index + 1)), opened);
  const extra = field.state.cards.filter(card => card.location.zone === 'extra');
  const target = extra[0], material = extra[1];
  const host = field.state.cards.find(card => card.instanceId === source)!;
  const location = host.location;
  if (location.zone !== 'monster' || target.identity.kind !== 'known') throw Error('Expected face-up host');
  const board = prepareCard(field, material.instanceId, { zone: 'material', host: { instanceId: source,
    occurrenceId: location.occurrenceId } });
  const subjects = { ...namedDeckCard, konamiIds: [90006] };
  const cost = selectorChoice('material', { side: 'actor', zones: ['monster'], relation: 'effectSource' });
  const deckSummon = clause('deck', { kind: 'summon', method: 'special', selector: subjects }, { phase: 'resolution' });
  for (const releases of [false, true]) {
    const extraSummon = clause('extra', { kind: 'summon', method: 'special',
      selector: { side: 'actor', zones: ['extra'], konamiIds: [target.identity.konamiId] },
      ...(releases && { materials: { choiceKey: cost.key, to: 'graveyard' } }) },
    { phase: 'resolution', choices: releases ? [cost] : [] });
    const effect = definition([deckSummon, extraSummon], { timing: responseTiming, activationContract:
      contract({ kind: 'processGroup', order: 'simultaneous', clauseKeys: ['deck', 'extra'] }) });
    const route = withEffects(board, effect);
    const inDeck = route.state.cards.find(row => row.location.zone === 'deck')!;
    const to = { ...location, occurrenceId: 'occurrence:new-main' } as const;
    const witness = applyOperations(route.state, [
      ...(releases ? [{ kind: 'move', card: at(board.state.cards.find(row => row.instanceId === material.instanceId)!),
        cause: 'rule', reason: 'send', to: { zone: 'graveyard', player: 'self' } } as const] : []),
      { kind: 'summon', method: 'special', card: at(target),
        to: { ...to, zone: 'extraMonster', slot: 0, occurrenceId: 'occurrence:new-extra' },
        materials: releases ? [{ card: at(host), to: { zone: 'graveyard', player: 'self' } }] : [] },
      { kind: 'summon', method: 'special', card: at(inDeck), to, materials: [] }],
    { catalog: route.catalog, actor: 'self', nodeId: 'node:simultaneous', evaluator: '7' });
    expect(witness.ok).toBe(releases);
    verify(route, runActivation(route, source, effect), releases ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, releases ? 'can' : 'cannot');
  }
});

it('checks an ordered face-down summon only when the definition permits it', () => {
  const { opened, source } = responseScene([90006]);
  const send = clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard',
    selector: { side: 'actor', zones: ['monster'], face: 'down' } }, { phase: 'resolution' });
  const card = opened.state.cards.find(row => row.location.zone === 'deck')!;
  const to = { ...fieldMonster(1), face: 'down', position: 'defense' } as const;
  const witness = applyOperations(opened.state, [
    { kind: 'summon', method: 'special', card: at(card), to, materials: [] },
    { kind: 'move', reason: 'send', cause: 'effect', card: { instanceId: card.instanceId, location: to },
      to: { zone: 'graveyard', player: 'self' } }],
  { catalog: opened.catalog, actor: 'self', nodeId: 'node:summon-then-send', evaluator: '7' });
  expect(witness.ok).toBe(true);
  for (const destinationFace of [undefined, 'down'] as const) {
    const first = clause('summon', { kind: 'summon', method: 'special',
      selector: namedDeckCard, destinationFace }, { phase: 'resolution' });
    const effect = definition([first, send], { timing: responseTiming, activationContract:
      contract({ kind: 'processGroup', order: 'ordered', clauseKeys: [first.key, send.key] }) });
    const route = withEffects(opened, effect);
    verify(route, runActivation(route, source, effect), destinationFace ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, destinationFace ? 'can' : 'cannot');
  }
});

it('keeps the hand selection for a later ordered clause even when a different graveyard card can move', () => {
  const { opened, source } = responseScene([]);
  const chosen = opened.opening.hand[1].card.instanceId, other = opened.opening.hand[2].card.instanceId;
  const hand = { side: 'actor', zones: ['hand'], konamiIds: [90002] } as const;
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const send = clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard', selector: hand },
    { phase: 'resolution', choices: [selectorChoice('chosen', hand)] });
  const banish = clause('banish', { kind: 'move', cause: 'effect', reason: 'banish', to: 'banished',
    destinationFace: 'up', selector: { side: 'actor', zones: ['graveyard'] } },
  { phase: 'resolution', subjectChoice: 'chosen' });
  const effect = definition([send, banish], { timing: responseTiming, activationContract:
    contract({ kind: 'processGroup', order: 'ordered', clauseKeys: [send.key, banish.key] }) });
  for (const hasOther of [false, true]) {
    const board = hasOther ? prepareCard(opened, other, graveyard) : opened;
    for (const isBanned of [false, true]) {
      const route = withEffects(withRestriction(board, source, { ...hand, zones: ['graveyard'] }, 'move', isBanned), effect);
      const before = structuredClone(route.state);
      const operations = applyOperations(route.state, [
        { kind: 'move', reason: 'send', cause: 'effect', card: at(route.state.cards.find(c => c.instanceId === chosen)!), to: graveyard },
        { kind: 'move', reason: 'banish', cause: 'effect', card: { instanceId: chosen, location: graveyard },
          to: { zone: 'banished', player: 'self', face: 'up' } },
      ], { catalog: route.catalog, actor: 'self', evaluator: '7', nodeId: 'node:ordered' });
      expect(operations.ok).toBe(!isBanned);
      verify(route, runActivation(route, source, effect), isBanned ? '条件を満たさない' : '合法');
      verifyQuery(route, source, effect, isBanned ? 'cannot' : 'can');
      expect(route.state).toEqual(before);
    }
  }
});

it('requires a surviving host for either encoding of a simultaneous material destination in either clause order', () => {
  const { opened, source } = responseScene([]);
  const xyz = opened.state.cards.filter(row => row.identity.kind === 'known' && row.identity.konamiId === 90103);
  const operand = opened.opening.hand[1].card.instanceId;
  const material = { side: 'actor', zones: ['hand'], konamiIds: [90002] } as const;
  const send = clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard',
    selector: { side: 'actor', zones: ['monster'], konamiIds: [90103] } }, { phase: 'resolution' });
  for (const count of [1, 2]) {
    const board = xyz.slice(0, count).reduce((route, card, i) =>
      prepareCard(route, card.instanceId, fieldMonster(i + 1)), opened);
    for (const kind of ['move', 'attach'] as const) {
      const attach = clause('attach', kind === 'attach' ? { kind, selector: material } :
        { kind, reason: 'material', cause: 'effect', to: 'material', selector: material }, { phase: 'resolution' });
      for (const attachesFirst of [true, false]) {
        const clauses = attachesFirst ? [attach, send] : [send, attach];
        const effect = definition(clauses, { timing: responseTiming, activationContract: contract({
          kind: 'processGroup', order: 'simultaneous', clauseKeys: clauses.map(row => row.key) }) });
        const route = withEffects(board, effect);
        const before = structuredClone(route.state);
        const hosts = route.state.cards.filter(row => xyz.some(x => x.instanceId === row.instanceId) && row.location.zone === 'monster');
        const outcomes = hosts.flatMap(host => hosts.map(leaving => {
          if (host.location.zone !== 'monster') throw Error('Expected monster');
          const ref = { instanceId: host.instanceId, occurrenceId: host.location.occurrenceId };
          const card = at(route.state.cards.find(row => row.instanceId === operand)!);
          const placing = kind === 'attach' ? { kind, card, host: ref } as const : { kind, card,
            reason: 'material', cause: 'effect', to: { zone: 'material', host: ref } } as const;
          const moving = { kind: 'move', reason: 'send', cause: 'effect', card: at(leaving),
            to: { zone: 'graveyard', player: 'self' } } as const;
          return applyOperations(route.state, attachesFirst ? [placing, moving] : [moving, placing],
            { catalog: route.catalog, actor: 'self', evaluator: '7', nodeId: 'node:hosts' });
        }));
        expect(outcomes.filter(row => row.ok)).toHaveLength(count * (count - 1));
        if (count === 1) expect(outcomes[0]).toMatchObject({ ok: false, diagnostic: {
          code: attachesFirst ? 'material-host-left' : 'material-host-invalid' } });
        verify(route, runActivation(route, source, effect), count === 1 ? '条件を満たさない' : '合法');
        verifyQuery(route, source, effect, count === 1 ? 'cannot' : 'can');
        expect(route.state).toEqual(before);
      }
    }
  }
});

it('keeps a resolution material choice across clauses and backtracks to another complete witness', () => {
  const { opened, source } = responseScene([90006]);
  const other = opened.state.cards.find(row => row.location.zone === 'deck')!;
  const unrelated = opened.opening.hand[1].card.instanceId;
  const field = { side: 'actor', zones: ['monster'] } as const;
  const material = selectorChoice('material', field);
  const summon = clause('summon', { kind: 'summon', method: 'special', selector: {
    side: 'actor', zones: ['extra'], konamiIds: [90103] }, materials: { choiceKey: material.key, to: 'graveyard' } },
  { phase: 'resolution', choices: [material] });
  const banish = clause('banish', { kind: 'move', cause: 'effect', reason: 'banish', to: 'banished',
    destinationFace: 'up', selector: { side: 'actor', zones: ['graveyard'] } }, {
    phase: 'resolution', subjectChoice: material.key });
  const effect = definition([summon, banish], { timing: responseTiming, activationContract:
    contract({ kind: 'processGroup', order: 'ordered', clauseKeys: [summon.key, banish.key] }) });
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const initial = prepareCard(opened, unrelated, graveyard);
  for (const hasAlternative of [false, true]) {
    const board = hasAlternative ? prepareCard(initial, other.instanceId, fieldMonster(1)) : initial;
    const route = withEffects(withRestriction(board, source, { side: 'actor', zones: ['graveyard'],
      konamiIds: [90001] }, 'move', true), effect);
    const summoned = route.state.cards.find(row => row.identity.kind === 'known' && row.identity.konamiId === 90103)!;
    const legal = route.state.cards.filter(card => card.location.zone === 'monster').filter(card =>
      applyOperations(route.state, [{ kind: 'summon', method: 'special', card: at(summoned),
        to: fieldMonster(2), materials: [{ card: at(card), to: graveyard }] },
      { kind: 'move', card: { instanceId: card.instanceId, location: graveyard }, cause: 'effect',
        reason: 'banish', to: { zone: 'banished', player: 'self', face: 'up' } }],
      { catalog: route.catalog, nodeId: 'node:material', actor: 'self', evaluator: '7' }).ok);
    expect(legal.map(card => card.instanceId)).toEqual(hasAlternative ? [other.instanceId] : []);
    verify(route, runActivation(route, source, effect), hasAlternative ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, hasAlternative ? 'can' : 'cannot');
  }
});

it('keeps both cards when a later clause needs the larger permitted resolution choice', () => {
  const { opened, source } = responseScene([]);
  const hand = { side: 'actor', zones: ['hand'], konamiIds: [90002, 90003] } as const;
  const chosen = { ...selectorChoice('chosen', hand), minimum: 1, maximum: 2 };
  const send = clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard', selector: hand },
    { phase: 'resolution', choices: [chosen] });
  const banish = clause('banish', { kind: 'move', cause: 'effect', reason: 'banish', to: 'banished',
    destinationFace: 'up', selector: { side: 'actor', zones: ['graveyard'] } },
  { phase: 'resolution', subjectChoice: chosen.key });
  const banished = { side: 'actor', zones: ['banished'] } as const;
  const returnBoth = clause('return', { kind: 'move', cause: 'effect', reason: 'return', to: 'hand', selector: banished },
    { phase: 'resolution', choices: [{ ...selectorChoice('pair', banished), minimum: 2, maximum: 2 }] });
  const clauses = [send, banish, returnBoth];
  const effect = definition(clauses, { timing: responseTiming, activationContract:
    contract({ kind: 'processGroup', order: 'ordered', clauseKeys: clauses.map(row => row.key) }) });
  for (const isBanned of [false, true]) {
    const route = withEffects(withRestriction(opened, source, { side: 'actor', zones: ['graveyard'],
      konamiIds: [90002] }, 'move', isBanned), effect);
    verify(route, runActivation(route, source, effect), isBanned ? '条件を満たさない' : '合法');
    verifyQuery(route, source, effect, isBanned ? 'cannot' : 'can');
  }
});

it('assigns a fresh occurrence when the same selected card re-enters the field in an ordered group', () => {
  const { opened, source } = responseScene([90006]);
  const actorCard = opened.state.cards.find(row => row.location.zone === 'deck')!;
  const board = prepareCard(opened, actorCard.instanceId, { zone: 'hand', player: 'self' });
  const hand = { side: 'actor', zones: ['hand'], konamiIds: [90006] } as const;
  const field = { ...hand, zones: ['monster'] } as const;
  const choice = selectorChoice('chosen', hand);
  const summon = { kind: 'summon', method: 'special', selector: hand } as const;
  const first = clause('first', summon, { phase: 'resolution', choices: [choice] });
  const back = clause('back', { kind: 'move', cause: 'effect', reason: 'return', to: 'hand', selector: field },
    { phase: 'resolution', subjectChoice: choice.key });
  const again = clause('again', summon, { phase: 'resolution', subjectChoice: choice.key });
  const clauses = [first, back, again];
  const effect = definition(clauses, { timing: responseTiming, activationContract:
    contract({ kind: 'processGroup', order: 'ordered', clauseKeys: clauses.map(row => row.key) }) });
  for (const isBanned of [false, true]) {
    const route = withEffects(withRestriction(board, source, field, 'move', isBanned), effect);
    const before = structuredClone(route.state);
    const card = at(route.state.cards.find(row => row.instanceId === actorCard.instanceId)!);
    const enter = { kind: 'summon', method: 'special', card, to: fieldMonster(1), materials: [] } as const;
    const leave = { kind: 'move', cause: 'effect', reason: 'return',
      card: { instanceId: card.instanceId, location: enter.to }, to: card.location } as const;
    for (const isFresh of [false, true]) {
      const occurrenceId = isFresh ? 'occurrence:second-visit' : enter.to.occurrenceId;
      const result = applyOperations(route.state, [enter, leave, { ...enter, to: { ...enter.to, occurrenceId } }],
        { catalog: route.catalog, actor: 'self', nodeId: 'node:reentry', evaluator: '7' });
      expect(result.ok).toBe(isFresh && !isBanned);
      if (!isFresh && !isBanned) expect(result).toMatchObject({ diagnostic: { code: 'field-occurrence-invalid' } });
      if (result.ok) {
        expect(result.value.retiredOccurrences).toContain(enter.to.occurrenceId);
        expect(result.value.cards.find(row => row.instanceId === card.instanceId)?.location).toEqual({ ...enter.to, occurrenceId });
      }
    }
    verify(route, runActivation(route, source, effect), isBanned ? '条件を満たさない' : '合法');
    verifyQuery(route, source, effect, isBanned ? 'cannot' : 'can');
    expect(route.state).toEqual(before);
  }
});

it('binds a shared resolution material choice across simultaneous summons', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const field = { side: 'actor', zones: ['monster'] } as const;
  for (const shared of [false, true]) {
    const entries = [90006, 90007].map((id, i) => {
      const material = selectorChoice(shared ? 'material' : 'material' + i, field);
      return clause('summon' + i, { kind: 'summon', method: 'special',
        selector: { ...namedDeckCard, konamiIds: [id] }, materials: { choiceKey: material.key, to: 'graveyard' } },
      { phase: 'resolution', choices: shared && i === 1 ? [] : [material] });
    });
    const clauseKeys = entries.map(entry => entry.key);
    const effect = definition(entries, { timing: responseTiming, activationContract:
      contract({ kind: 'processGroup', order: 'simultaneous', clauseKeys }) });
    for (const count of [1, 2]) {
      const route = withEffects(count === 1 ? opened : prepareCard(opened, opened.state.cards.find(card => card.location.zone === 'extra')!.instanceId,
        fieldMonster(1)), effect);
      const before = structuredClone(route.state);
      const monsters = route.state.cards.filter(card => card.location.zone === 'monster');
      const deck = route.state.cards.filter(card => card.location.zone === 'deck');
      const second = entries[1];
      if (second.capability !== 'supported') throw Error('Expected a summon definition');
      const results = monsters.flatMap(a => monsters.map(b => {
        const summons = deck.map((card, i) => ({ kind: 'summon', method: 'special', card: at(card),
          to: fieldMonster(i + 2), materials: [{ card: at(i ? b : a), to: { zone: 'graveyard', player: 'self' } }] } as const));
        const firstChoice = { kind: 'cards', choiceKey: shared ? 'material' : 'material0', cards: [a.instanceId] } as const;
        const secondChoice = { kind: 'cards', choiceKey: 'material1', cards: [b.instanceId] } as const;
        const binding = checkQuantity(second.action, { clauseKey: second.key, phase: 'resolution', status: 'applied',
          choices: shared ? [] : [secondChoice], operations: [summons[1]] }, second.subjectChoice, [firstChoice]);
        expect(binding).toBe(shared && a !== b ? 'choice' : undefined);
        const applied = applyOperations(route.state, summons,
          { catalog: route.catalog, actor: 'self', nodeId: 'node:pair', evaluator: '7' });
        expect(applied.ok).toBe(a !== b);
        return !binding && applied.ok;
      }));
      const legal = !shared && count === 2;
      expect(results.filter(Boolean)).toHaveLength(legal ? 2 : 0);
      verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
      verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
      expect(route.state).toEqual(before);
    }
  }
});

it('uses one empty selection for an optional material shared by two simultaneous summons', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const material = { ...selectorChoice('material', { side: 'actor', zones: ['monster'], relation: 'effectSource' }),
    minimum: 0 };
  const clauses = [90006, 90007].map((id, i) => clause('summon' + i, { kind: 'summon', method: 'special',
    selector: { ...namedDeckCard, konamiIds: [id] }, materials: { choiceKey: material.key, to: 'graveyard' } },
  { phase: 'resolution', choices: i === 0 ? [material] : [] }));
  const effect = definition(clauses, { timing: responseTiming, activationContract: contract({
    kind: 'distinctProcesses', clauseKeys: clauses.map(row => row.key) }) });
  const extra = opened.state.cards.filter(card => card.location.zone === 'extra');
  for (const free of [1, 2]) {
    const board = extra.slice(0, 4 - free).reduce((route, card, i) =>
      prepareCard(route, card.instanceId, fieldMonster(i + 1)), opened);
    const route = withEffects(board, effect);
    const deploy = route.state.cards.filter(card => card.location.zone === 'deck');
    const host = at(route.state.cards.find(card => card.instanceId === source)!);
    const slots = [0, 1, 2, 3, 4];
    for (const useHost of [false, true]) {
      const materials = useHost ? [{ card: host, to: { zone: 'graveyard', player: 'self' } }] as const : [];
      const results = slots.flatMap(a => slots.map(b => applyOperations(route.state, deploy.map((card, i) =>
        ({ kind: 'summon', method: 'special', card: at(card), materials,
          to: { ...fieldMonster(i ? b : a), occurrenceId: `occurrence:deployed-${i}` } })),
      { catalog: route.catalog, actor: 'self', nodeId: 'node:optional-material', evaluator: '7' })));
      expect(results.filter(row => row.ok)).toHaveLength(useHost ? 0 : free * (free - 1));
    }
    verify(route, runActivation(route, source, effect), free === 2 ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, free === 2 ? 'can' : 'cannot');
  }
});

it('shares a single selection between a simultaneous material and a clause subject in either order', () => {
  const { opened, source } = responseScene([90006]);
  const field = { side: 'actor', zones: ['monster'] } as const;
  const first = selectorChoice('chosen', field);
  const board = prepareCard(opened, opened.state.cards.find(row => row.location.zone === 'extra')!.instanceId,
    fieldMonster(1));
  for (const sharesChoice of [false, true]) {
    const entries = [
      clause('summon', { kind: 'summon', method: 'special', selector: namedDeckCard,
        materials: { choiceKey: first.key, to: 'graveyard' } }, { phase: 'resolution', choices: [first] }),
      clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard', selector: field },
        { phase: 'resolution', ...(sharesChoice ? { subjectChoice: first.key } : { choices: [selectorChoice('other', field)] }) }),
    ];
    for (const clauseKeys of [['summon', 'send'], ['send', 'summon']]) {
      const effect = definition(entries, { timing: responseTiming, activationContract: contract({
        kind: 'processGroup', order: 'simultaneous', clauseKeys }) });
      const route = withEffects(board, effect);
      verify(route, runActivation(route, source, effect), sharesChoice ? '条件を満たさない' : '合法');
      verifyQuery(route, source, effect, sharesChoice ? 'cannot' : 'can');
    }
  }
});

it('places a response card using an occurrence absent from both the field and the retired history', () => {
  const { opened, source } = responseScene([]);
  const effect = { ...spellTrapActivation(90002, 'hand', 'response'), activationContract: contract({ kind: 'none' }) };
  const route = withEffects(opened, effect);
  const catalog = { ...route.catalog, cards: route.catalog.cards.map(row => row.konamiId === effect.konamiId
    ? { ...row, isQuickPlaySpell: true } : row) };
  const spell = at(route.state.cards.find(row => row.instanceId === opened.opening.hand[1].card.instanceId)!);
  function placement(state: RouteSession['state']) {
    const answer = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: 'self', source: spell });
    expect(answer.kind).toBe('can');
    if (answer.kind !== 'can') throw Error('Expected a legal response');
    const operation = answer.facts.clauses.flatMap(row => row.operations).find(op => op.kind === 'move');
    if (operation?.to.zone !== 'spellTrap') throw Error('Expected a Spell placement');
    expect(applyNode(state, directActivation(state, spell.instanceId, effect, 'self', answer.facts.clauses), catalog))
      .toMatchObject({ ok: true, judgment: { status: '合法' } });
    return operation.to.occurrenceId;
  }
  const first = placement(route.state);
  const active = prepareCard(route, source, { ...fieldMonster(0), occurrenceId: first });
  const second = placement(active.state);
  expect(second).not.toBe(first);
  const before = { ...active.state, retiredOccurrences: [second] };
  const saved = structuredClone(before);
  expect([first, second]).not.toContain(placement(before));
  expect(before).toEqual(saved);
});

it('can keep a shared material choice empty when an optional field move frees the second summon zone', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const extra = opened.state.cards.filter(card => card.location.zone === 'extra');
  const board = extra.slice(0, 3).reduce((route, card, i) => prepareCard(route, card.instanceId, fieldMonster(i + 1)), opened);
  const field = { side: 'actor', zones: ['monster'], relation: 'effectSource' } as const;
  const material = { ...selectorChoice('material', field), minimum: 0 };
  const release = clause('release', { kind: 'move', reason: 'send', cause: 'effect', to: 'graveyard', selector: field },
    { phase: 'resolution', choices: [{ ...selectorChoice('release-card', field), minimum: 0 }] });
  const clauses = [release, ...[90006, 90007].map((id, i) => clause('summon' + i, { kind: 'summon', method: 'special',
    selector: { ...namedDeckCard, konamiIds: [id] }, materials: { choiceKey: material.key, to: 'graveyard' } },
  { phase: 'resolution', choices: i === 0 ? [material] : [] }))];
  const effect = definition(clauses, { timing: responseTiming, activationContract:
    contract({ kind: 'processGroup', order: 'simultaneous', clauseKeys: clauses.map(row => row.key) }) });
  for (const isBanned of [false, true]) {
    const route = withEffects(withRestriction(board, source, field, 'move', isBanned), effect);
    const actor = at(route.state.cards.find(row => row.instanceId === source)!);
    const summons = route.state.cards.filter(row => row.location.zone === 'deck').map((card, i) =>
      ({ kind: 'summon', method: 'special', card: at(card), materials: [],
        to: { ...fieldMonster(i ? 4 : 0), occurrenceId: `occurrence:incoming-${i}` } } as const));
    const applied = applyOperations(route.state, [{ kind: 'move', card: actor, cause: 'effect', reason: 'send',
      to: { zone: 'graveyard', player: 'self' } }, ...summons],
    { catalog: route.catalog, actor: 'self', nodeId: 'node:release', evaluator: '7' });
    expect(applied.ok).toBe(!isBanned);
    verify(route, runActivation(route, source, effect), isBanned ? '条件を満たさない' : '合法');
    verifyQuery(route, source, effect, isBanned ? 'cannot' : 'can');
  }
});

it('binds a graveyard choice on its declaring board before or between the required moves', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const [a, b] = opened.state.cards.filter(row => row.location.zone === 'deck');
  const hand = { zone: 'hand', player: 'self' } as const;
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const grave = { side: 'actor', zones: ['graveyard'] } as const;
  const chosen = selectorChoice('chosen', grave);
  const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [chosen] });
  const send = clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard',
    selector: { side: 'actor', zones: ['hand'], konamiIds: [90006] } }, { phase: 'resolution' });
  const banish = clause('banish', { kind: 'move', cause: 'effect', reason: 'banish', to: 'banished',
    destinationFace: 'up', selector: grave }, { phase: 'resolution', subjectChoice: chosen.key });
  const initial = prepareCard(opened, a.instanceId, hand);
  for (const picksFirst of [true, false]) {
    const effect = definition(picksFirst ? [pick, send, banish] : [send, pick, banish], { timing: responseTiming,
      activationContract: contract({ kind: 'processGroup', order: 'ordered', clauseKeys: [send.key, banish.key] }) });
    for (const hasB of [false, true]) {
      for (const bansB of [false, true]) {
        const board = hasB ? prepareCard(initial, b.instanceId, graveyard) : initial;
        const route = withEffects(withRestriction(board, source, { ...grave, konamiIds: [90007] }, 'move', bansB), effect);
        const before = structuredClone(route.state);
        const context = { catalog: route.catalog, actor: 'self', evaluator: '7', nodeId: 'node:pick' } as const;
        const sent = valueOf(applyOperations(before, [{ kind: 'move', card: { instanceId: a.instanceId, location: hand },
          to: graveyard, reason: 'send', cause: 'effect' }], context));
        const candidates = (picksFirst ? before : sent).cards.filter(row => row.location.zone === 'graveyard');
        const possible = candidates.filter(card => applyOperations(sent, [{ kind: 'move', reason: 'banish', cause: 'effect',
          card: at(card), to: { zone: 'banished', player: 'self', face: 'up' } }], context).ok);
        const legal = !picksFirst || (hasB && !bansB);
        expect(possible.length > 0).toBe(legal);
        verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
        verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
        expect(route.state).toEqual(before);
      }
    }
  }
});

it('reports the missing declaration board when a required process omits the preceding move', () => {
  const { opened, source } = responseScene([90006]);
  const grave: Selector = { side: 'actor', zones: ['graveyard'] };
  const chosen = selectorChoice('chosen', grave);
  const send = clause('send', { kind: 'move', selector: namedDeckCard, to: 'graveyard', reason: 'send',
    cause: 'effect' }, { phase: 'resolution' });
  const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [chosen] });
  const banish = clause('banish', { kind: 'move', selector: grave, to: 'banished', destinationFace: 'up',
    reason: 'banish', cause: 'effect' }, { phase: 'resolution', subjectChoice: chosen.key });
  for (const keys of [[banish.key], [banish.key, send.key], [send.key, banish.key]]) {
    const includeSend = keys[0] === send.key;
    const effect = definition([send, pick, banish], { timing: responseTiming, activationContract: contract(keys.length === 1
      ? process(banish.key) : { kind: 'processGroup', order: 'ordered', clauseKeys: keys }) });
    const route = withEffects(opened, effect);
    const attempt = runActivation(route, source, effect);
    verify(route, attempt, includeSend ? '合法' : '自動判定未対応');
    verifyQuery(route, source, effect, includeSend ? 'can' : 'undecidable');
    if (includeSend) continue;
    const finding = { code: 'activation-applicability-unsupported',
      reason: expect.stringContaining('カードを選ぶ時点とそのカードを使う時点の盤面') };
    expect(attempt.direct).toMatchObject({ judgment: { finding } });
    const card = route.state.cards.find(row => row.instanceId === source)!;
    expect(queryResponseEligibility(route.state, route.state.window!, reference(effect), route.catalog,
      { player: 'self', source: at(card) })).toMatchObject({ kind: 'undecidable', ...finding });
  }
});

it('keeps the declared material when a later summon adds another eligible monster', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const field: Selector = { side: 'actor', zones: ['monster'] };
  const material = selectorChoice('material', field);
  const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [material] });
  const first = clause('first', { kind: 'summon', method: 'special', selector: namedDeckCard }, { phase: 'resolution' });
  const second = clause('second', { kind: 'summon', method: 'special',
    selector: { ...namedDeckCard, konamiIds: [90007] }, materials: { choiceKey: material.key, to: 'graveyard' } },
  { phase: 'resolution' });
  const effect = definition([pick, first, second], { timing: responseTiming, activationContract:
    contract({ kind: 'processGroup', order: 'ordered', clauseKeys: [first.key, second.key] }) });
  const another = opened.state.cards.find(row => row.location.zone === 'extra')!;
  for (const hasAlternative of [false, true]) {
    const initial = hasAlternative ? prepareCard(opened, another.instanceId, fieldMonster(1)) : opened;
    const route = withEffects(withRestriction(initial, source, { ...field, relation: 'effectSource' }, 'move', true), effect);
    const deck = route.state.cards.filter(row => row.location.zone === 'deck');
    const legal = route.state.cards.filter(row => row.location.zone === 'monster').filter(candidate => {
      const summons = deck.map((card, index) => ({ kind: 'summon', method: 'special', card: at(card),
        to: { ...fieldMonster(2 + index), occurrenceId: `occurrence:material-test-${index}` } as const,
        materials: index ? [{ card: at(candidate), to: { zone: 'graveyard', player: 'self' } as const }] : [] } as const));
      return applyOperations(route.state, summons, { catalog: route.catalog, actor: 'self',
        nodeId: 'node:material-test', evaluator: '7' }).ok;
    });
    expect(legal.map(card => card.instanceId)).toEqual(hasAlternative ? [another.instanceId] : []);
    verify(route, runActivation(route, source, effect), hasAlternative ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, hasAlternative ? 'can' : 'cannot');
  }
});

it('reports a decisive missing Level at an earlier choice and tries another proven candidate', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const grave: Selector = { side: 'actor', zones: ['graveyard'] };
  const chosen = selectorChoice('chosen', { ...grave, maxLevel: 5 });
  const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [chosen] });
  const banish = clause('banish', { kind: 'move', selector: grave, to: 'banished', destinationFace: 'up',
    reason: 'banish', cause: 'effect' }, { phase: 'resolution', subjectChoice: chosen.key });
  const effect = definition([pick, banish], { timing: responseTiming, activationContract: contract(process(banish.key)) });
  const deck = opened.state.cards.filter(row => row.location.zone === 'deck');
  for (const hasProvenCandidate of [false, true]) {
    const cards = hasProvenCandidate ? deck : [deck[0]];
    const session = withEffects(cards.reduce((state, card) =>
      prepareCard(state, card.instanceId, { zone: 'graveyard', player: 'self' }), opened), effect);
    const route = { ...session, catalog: { ...session.catalog, cards: session.catalog.cards.map(card =>
      [90006, 90007].includes(card.konamiId) ? { ...card, attributes: { ...card.attributes,
        level: card.konamiId === 90007 ? 4 : undefined } } : card) } };
    const attempt = runActivation(route, source, effect);
    verify(route, attempt, hasProvenCandidate ? '合法' : '情報不足');
    verifyQuery(route, source, effect, hasProvenCandidate ? 'can' : 'undecidable');
    if (!hasProvenCandidate) expect(attempt.direct).toMatchObject({ judgment: { finding: {
      code: 'selector-fact-unknown', factKey: 'level',
    } } });
  }
});

it('uses the applied activation clause when the declaring choice depends on it', () => {
  const { opened, source } = responseScene([90006]);
  const mode = clause('mode', { kind: 'choose' }, { choices: [{
    kind: 'option', key: 'mode', optionKeys: ['skip', 'use'], optionLabels: { skip: 'skip', use: 'use' } }] });
  const chosen = selectorChoice('chosen', namedDeckCard);
  const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [chosen],
    requiresApplied: mode.key, whenOption: { choiceKey: 'mode', optionKey: 'use' } });
  const move = clause('add', { kind: 'move', selector: namedDeckCard, to: 'hand', reason: 'addToHand',
    cause: 'effect' }, { phase: 'resolution', subjectChoice: chosen.key });
  const effect = definition([mode, pick, move], { timing: responseTiming, activationContract: contract(process(move.key)) });
  const route = withEffects(opened, effect);
  for (const optionKey of ['skip', 'use']) {
    const entry = { clauseKey: mode.key, phase: 'activation', status: 'applied', choices: [
      { kind: 'option', choiceKey: 'mode', optionKey }], operations: [] } as const;
    const attempt = runActivation(route, source, effect, question =>
      question.kind === 'option' ? select(optionKey) : undefined, [entry]);
    verify(route, attempt, optionKey === 'use' ? '合法' : '条件を満たさない');
  }
  verifyQuery(route, source, effect, 'can');
});

it('judges the selected graveyard card across an omitted move by the identities it can affect', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const [a, b] = opened.state.cards.filter(row => row.location.zone === 'deck');
  const grave: Selector = { side: 'actor', zones: ['graveyard'] };
  const initial = prepareCard(opened, a.instanceId, { zone: 'hand', player: 'self' });
  const send = clause('send', { kind: 'move', selector: { ...namedDeckCard, zones: ['hand'] },
    to: 'graveyard', cause: 'effect', reason: 'send' }, { phase: 'resolution' });
  for (const namesB of [true, false]) {
    const choice = selectorChoice('chosen', namesB ? { ...grave, konamiIds: [90007] } : grave);
    const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [choice] });
    const banish = clause('banish', { kind: 'move', reason: 'banish', cause: 'effect', selector: grave,
      to: 'banished', destinationFace: 'up' }, { phase: 'resolution', subjectChoice: choice.key });
    const effect = definition([send, pick, banish], { timing: responseTiming, activationContract: contract(process(banish.key)) });
    for (const hasB of [false, true]) {
      const board = hasB ? prepareCard(initial, b.instanceId, { zone: 'graveyard', player: 'self' }) : initial;
      for (const duration of [undefined, 'endOfTurn', 'whileFaceUp'] as const) {
        const banned = !!duration;
        const session = withEffects(withRestriction(board, source, grave, 'move', banned), effect);
        const route = { ...session, state: { ...session.state, restrictions: session.state.restrictions.map(rule =>
          ({ ...rule, definition: { ...rule.definition, duration: duration! } })) } };
        const before = structuredClone(route.state);
        const context = { catalog: route.catalog, actor: 'self', nodeId: 'node:gap-check', evaluator: '7' } as const;
        const sent = valueOf(applyOperations(route.state, [{ kind: 'move', card: at(route.state.cards.find(row => row.instanceId === a.instanceId)!),
          reason: 'send', cause: 'effect', to: { zone: 'graveyard', player: 'self' } }], context));
        for (const state of [route.state, sent]) {
          const legal = state.cards.filter(row => row.location.zone === 'graveyard' && (!namesB || row.instanceId === b.instanceId))
            .filter(row => applyOperations(state, [{ kind: 'move', card: at(row), reason: 'banish', cause: 'effect',
              to: { zone: 'banished', player: 'self', face: 'up' } }], context).ok);
          const expected = (hasB && !banned ? 1 : 0) + (!namesB && !banned && state === sent ? 1 : 0);
          expect(legal).toHaveLength(expected);
        }
        const verdict = banned ? '条件を満たさない' : namesB ? (hasB ? '合法' : '条件を満たさない') : '自動判定未対応';
        verify(route, runActivation(route, source, effect), verdict);
        verifyQuery(route, source, effect, verdict === '合法' ? 'can' : verdict === '条件を満たさない' ? 'cannot' : 'undecidable');
        expect(route.state).toEqual(before);
      }
    }
  }
});

it('uses the recorded send candidates and keeps a field prohibition only while its source can stay', () => {
  const { opened, source } = responseScene([90007]);
  const grave: Selector = { side: 'actor', zones: ['graveyard'] };
  const other = opened.state.cards.find(card => card.location.zone === 'deck')!;
  const initial = prepareCard(opened, other.instanceId, { zone: 'graveyard', player: 'self' });
  const pick = selectorChoice('chosen', { ...grave, konamiIds: [90007] });
  const selectCard = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [pick] });
  const banish = clause('banish', { kind: 'move', cause: 'effect', reason: 'banish', selector: grave,
    to: 'banished', destinationFace: 'up' }, { phase: 'resolution', subjectChoice: pick.key });
  for (const from of ['hand', 'ruleSource', 'anotherMonster'] as const) {
    const zone = from === 'hand' ? 'hand' : 'monster';
    const second = initial.opening.hand[1].card.instanceId;
    const board = from === 'anotherMonster' ? prepareCard(initial, second, fieldMonster(1)) : initial;
    const selector: Selector = { side: 'actor', zones: [zone], konamiIds: from === 'anotherMonster' ? [90002] : undefined };
    const send = clause('send', { kind: 'move', reason: 'send', cause: 'effect',
      selector, to: 'graveyard' }, { phase: 'resolution' });
    const effect = definition([send, selectCard, banish], { timing: responseTiming, activationContract: contract(process(banish.key)) });
    for (const banned of [false, true]) {
      const session = withEffects(withRestriction(board, source, grave, 'move', banned), effect);
      const route = { ...session, state: { ...session.state, restrictions: session.state.restrictions.map(rule =>
        ({ ...rule, definition: { ...rule.definition, duration: 'whileOnField' as const } })) } };
      const context = { actor: 'self', catalog: route.catalog, nodeId: 'node:source-leaves', evaluator: '7' } as const;
      const operand = route.state.cards.find(card => card.location.zone === zone
        && (from !== 'anotherMonster' || card.instanceId === second))!;
      const sent = valueOf(applyOperations(route.state, [{ kind: 'move', card: at(operand), reason: 'send', cause: 'effect',
        to: { zone: 'graveyard', player: 'self' } }], context));
      const b = route.state.cards.find(card => card.instanceId === other.instanceId)!;
      const outcomes = [route.state, sent].map(state => applyOperations(state, [{ kind: 'move', card: at(b), reason: 'banish',
        cause: 'effect', to: { zone: 'banished', player: 'self', face: 'up' } }], context).ok);
      expect(outcomes).toEqual([!banned, !banned || from === 'ruleSource']);
      const verdict = outcomes.every(Boolean) ? '合法' : outcomes.some(Boolean) ? '自動判定未対応' : '条件を満たさない';
      verify(route, runActivation(route, source, effect), verdict);
      verifyQuery(route, source, effect, verdict === '合法' ? 'can' : verdict === '条件を満たさない' ? 'cannot' : 'undecidable');
    }
  }
});

it('establishes each external choice prerequisite before ordered and simultaneous consumers', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const other = { ...namedDeckCard, konamiIds: [90007] };
  const a = selectorChoice('first', namedDeckCard), b = selectorChoice('second', other);
  const first = clause('pick-a', { kind: 'choose' }, { phase: 'resolution', choices: [a] });
  const second = clause('pick-b', { kind: 'choose' },
    { phase: 'resolution', choices: [b], requiresApplied: first.key });
  const take = (selector: Selector, subjectChoice: string) => clause('take-' + subjectChoice,
    { kind: 'move', reason: 'addToHand', cause: 'effect', to: 'hand', selector },
    { phase: 'resolution', subjectChoice });
  const moves = [take(namedDeckCard, a.key), take(other, b.key)];
  for (const order of ['ordered', 'simultaneous'] as const) {
    for (const onlySecond of [false, true]) {
      const effect = definition([first, second, ...moves], { timing: responseTiming, activationContract:
        contract({ kind: 'processGroup', order, clauseKeys: (onlySecond ? [moves[1]] : moves).map(row => row.key) }) });
      const unavailable = opened.state.cards.find(row => row.location.zone === 'deck')!;
      for (const hasFirst of [false, true]) {
        const board = hasFirst ? opened : prepareCard(opened, unavailable.instanceId, { zone: 'graveyard', player: 'self' });
        const route = withEffects(board, effect);
        const deck = route.state.cards.filter(card => card.location.zone === 'deck');
        expect(deck.some(card => card.identity.kind === 'known' && card.identity.konamiId === 90006)).toBe(hasFirst);
        const witnesses = deck.filter(card => !onlySecond || card.identity.kind === 'known' && card.identity.konamiId === 90007);
        expect(applyOperations(route.state, witnesses.map(card => ({ kind: 'move', card: at(card),
          reason: 'addToHand', cause: 'effect', to: { zone: 'hand', player: 'self' } })), {
          actor: 'self', nodeId: 'node:guarded', catalog: route.catalog, evaluator: '7' }).ok).toBe(true);
        verify(route, runActivation(route, source, effect), hasFirst ? '合法' : '条件を満たさない');
        verifyQuery(route, source, effect, hasFirst ? 'can' : 'cannot');
      }
    }
  }
});

it('keeps a missing Level only for choices that could complete the required move', () => {
  const { opened, source } = responseScene([90007]);
  const grave: Selector = { side: 'actor', zones: ['graveyard'] };
  const chosen = selectorChoice('chosen', { ...grave, maxLevel: 5 });
  const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [chosen] });
  const banish = clause('banish', { kind: 'move', selector: grave, to: 'banished', destinationFace: 'up',
    reason: 'banish', cause: 'effect' }, { phase: 'resolution', subjectChoice: chosen.key });
  const effect = definition([pick, banish], { timing: responseTiming, activationContract: contract(process(banish.key)) });
  const card = opened.state.cards.find(row => row.location.zone === 'deck')!;
  const graveyard = prepareCard(opened, card.instanceId, { zone: 'graveyard', player: 'self' });
  for (const forbidden of [undefined, grave, { ...grave, konamiIds: [90007] }]) {
    const session = withEffects(withRestriction(graveyard, source, forbidden ?? grave, 'move', !!forbidden), effect);
    const route = { ...session, catalog: { ...session.catalog, cards: session.catalog.cards.map(row => row.konamiId === 90007
      ? { ...row, attributes: { ...row.attributes, level: undefined } } : row) } };
    for (const level of [4, 6]) {
      const known = { ...session, catalog: { ...session.catalog, cards: session.catalog.cards.map(row =>
        row.konamiId === 90007 ? { ...row, attributes: { ...row.attributes, level } } : row) } };
      const possible = level <= 5 && !forbidden;
      verify(known, runActivation(known, source, effect), possible ? '合法' : '条件を満たさない');
      verifyQuery(known, source, effect, possible ? 'can' : 'cannot');
    }
    const operand = route.state.cards.find(row => row.instanceId === card.instanceId)!;
    expect(applyOperations(route.state, [{ kind: 'move', card: at(operand), reason: 'banish', cause: 'effect',
      to: { zone: 'banished', player: 'self', face: 'up' } }], { actor: 'self', catalog: route.catalog,
      nodeId: 'node:level', evaluator: '7' }).ok).toBe(!forbidden);
    const attempt = runActivation(route, source, effect);
    verify(route, attempt, forbidden ? '条件を満たさない' : '情報不足');
    verifyQuery(route, source, effect, forbidden ? 'cannot' : 'undecidable');
    if (!forbidden) expect(attempt.direct).toMatchObject({ judgment: { finding: { code: 'selector-fact-unknown', factKey: 'level' } } });
  }
});

it.each(['process', 'ordered', 'simultaneous'] as const)(
  'requires the selected option to enable the %s witness and its prerequisites', kind => {
    const { opened, source } = responseScene([90006, 90007]);
    const [a, b] = opened.state.cards.filter(row => row.location.zone === 'deck');
    const grave: Selector = { side: 'actor', zones: ['graveyard'] };
    const ready = prepareCard(prepareCard(opened, a.instanceId, { zone: 'hand', player: 'self' }),
      b.instanceId, { zone: 'graveyard', player: 'self' });
    const mode = clause('mode', { kind: 'choose' }, { choices: [{ kind: 'option', key: 'mode',
      optionKeys: ['skip', 'use'], optionLabels: { skip: 'skip', use: 'use' } }] });
    const whenOption = { choiceKey: 'mode', optionKey: 'use' };
    const send = clause('send', { kind: 'move', selector: { ...namedDeckCard, zones: ['hand'] },
      to: 'graveyard', reason: 'send', cause: 'effect' }, { phase: 'resolution', whenOption });
    const chosen = selectorChoice('chosen', grave);
    const pick = clause('pick', { kind: 'choose' }, {
      phase: 'resolution', choices: [chosen], requiresApplied: send.key });
    const banish = clause('banish', { kind: 'move', selector: grave, to: 'banished', destinationFace: 'up',
      reason: 'banish', cause: 'effect' }, { phase: 'resolution', subjectChoice: chosen.key });
    const requirement = kind === 'process' ? process(send.key)
      : { kind: 'processGroup' as const, order: kind, clauseKeys: [send.key, banish.key] };
    for (const amount of [0, 8000, 8001]) {
      const pay = clause('pay', { kind: 'payLifePoints', amount }, { whenOption });
      const effect = definition([mode, ...(amount ? [pay] : []), send, pick, banish],
        { timing: responseTiming, activationContract: contract(requirement) });
      const route = withEffects(ready, effect);
      const before = structuredClone(route.state);
      for (const optionKey of ['skip', 'use']) {
        const entries: ExecutableNode['clauses'][number][] = [{ clauseKey: mode.key, phase: 'activation',
          status: 'applied', operations: [], choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] }];
        if (amount && optionKey === 'use') entries.push({ clauseKey: pay.key, phase: 'activation', status: 'applied',
          choices: [], operations: [{ kind: 'payLifePoints', player: 'self', amount }] });
        if (amount && optionKey === 'skip') entries.push({ clauseKey: pay.key, phase: 'activation', status: 'skipped',
          code: 'not-selected', reason: 'skip', choices: [], operations: [] });
        const attempt = runActivation(route, source, effect, q => q.kind === 'option' ? select(optionKey) : undefined, entries);
        const payable = amount <= before.players.self.lifePoints;
        verify(route, attempt, optionKey === 'use' && payable ? '合法' : '条件を満たさない',
          optionKey === 'skip' || payable ? 'activation-applicability-unmet' : 'life-point-payment-invalid');
      }
      verifyQuery(route, source, effect, amount > 8000 ? 'cannot' : 'can');
      const sourceCard = route.state.cards.find(card => card.instanceId === source)!;
      const answer = queryResponseEligibility(route.state, route.state.window!, reference(effect),
        route.catalog, { player: 'self', source: at(sourceCard) });
      if (amount > 8000) expect(answer).toMatchObject({ kind: 'cannot', code: 'response-options-refused', missingFacts: [] });
      else expect(answer).toMatchObject({ kind: 'can', facts: { clauses: expect.arrayContaining([
        expect.objectContaining({ clauseKey: mode.key, choices: [{ kind: 'option', choiceKey: 'mode', optionKey: 'use' }] }),
      ]) } });
      expect(route.state).toEqual(before);
    }
  });

it('checks a required clause whose prerequisite is disabled by the declared option', () => {
  const { opened, source } = responseScene([90006]);
  const mode = clause('mode', { kind: 'choose' }, { choices: [{ kind: 'option', key: 'mode',
    optionKeys: ['skip', 'use'], optionLabels: { skip: 'skip', use: 'use' } }] });
  const prerequisite = clause('ready', { kind: 'choose' }, { phase: 'resolution',
    whenOption: { choiceKey: 'mode', optionKey: 'use' } });
  const required = { ...findInDeck(namedDeckCard), requiresApplied: prerequisite.key };
  const effect = definition([mode, prerequisite, required],
    { timing: responseTiming, activationContract: contract(process(required.key)) });
  const route = withEffects(opened, effect);
  for (const optionKey of ['skip', 'use']) {
    const choice = { kind: 'option', choiceKey: 'mode', optionKey } as const;
    const entries = [{ clauseKey: mode.key, phase: 'activation', status: 'applied', choices: [choice], operations: [] }] as const;
    verify(route, runActivation(route, source, effect, q => q.kind === 'option' ? select(optionKey) : undefined, entries),
      optionKey === 'skip' ? '条件を満たさない' : '合法');
  }
  verifyQuery(route, source, effect, 'can');
});

it('retains uncertainty when an untried or unread option could enable the required clause', () => {
  const { opened, source } = responseScene([90006]);
  for (const count of [2, 300]) {
    const keys = Array.from({ length: count }, (_, index) => String(index));
    const use = keys[count - 1];
    const mode = clause('mode', { kind: 'choose' }, { choices: [{ kind: 'option', key: 'mode',
      optionKeys: keys, optionLabels: Object.fromEntries(keys.map(key => [key, key])) }] });
    const send = { ...findInDeck(namedDeckCard), whenOption: { choiceKey: 'mode', optionKey: use } };
    const requirements: Record<string, ActivationRequirement> = Object.fromEntries(keys.map(key => [key, process(send.key)]));
    if (count === 2) requirements[use] = { kind: 'unsupported', reason: '適用範囲を確認できません。' };
    const effect = definition([mode, send], { timing: responseTiming, activationContract: contract({
      kind: 'option', choiceKey: 'mode', clauseKey: mode.key, options: requirements }) });
    const route = withEffects(opened, effect);
    for (const optionKey of [keys[0], use]) {
      const entries = [{ clauseKey: mode.key, phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] }] as const;
      const attempt = runActivation(route, source, effect, question => question.kind === 'option' ? select(optionKey) : undefined, entries);
      verify(route, attempt, optionKey !== use ? '条件を満たさない' : count === 2 ? '自動判定未対応' : '合法');
    }
    const card = route.state.cards.find(card => card.instanceId === source)!;
    expect(queryResponseEligibility(route.state, route.state.window!, reference(effect), route.catalog,
      { player: 'self', source: at(card) })).toMatchObject({ kind: 'undecidable',
      code: count === 2 ? 'activation-applicability-unsupported' : 'response-search-limit' });
  }
});

it('requires an enabled prerequisite to succeed before its dependent ordered operation', () => {
  const { opened, source } = responseScene([90006, 90007]);
  const mode = clause('mode', { kind: 'choose' }, { choices: [{ kind: 'option', key: 'mode',
    optionKeys: ['skip', 'use'], optionLabels: { skip: 'skip', use: 'use' } }] });
  const send = { ...findInDeck(namedDeckCard), whenOption: { choiceKey: 'mode', optionKey: 'use' } };
  const next = clause('next', { kind: 'move', selector: { ...namedDeckCard, konamiIds: [90007] },
    to: 'graveyard', reason: 'send', cause: 'effect' }, { phase: 'resolution', requiresApplied: send.key });
  for (const ordered of [true, false]) {
    const effect = definition([mode, send, next], { timing: responseTiming, activationContract: contract({
      kind: 'processGroup', order: 'ordered', clauseKeys: ordered ? [send.key, next.key] : [next.key, send.key] }) });
    const route = withEffects(opened, effect);
    for (const optionKey of ['skip', 'use']) {
      const entries = [{ clauseKey: mode.key, phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] }] as const;
      verify(route, runActivation(route, source, effect, q => q.kind === 'option' ? select(optionKey) : undefined, entries),
        ordered && optionKey === 'use' ? '合法' : '条件を満たさない');
    }
    verifyQuery(route, source, effect, ordered ? 'can' : 'cannot');
  }
});

it.each(['process', 'ordered', 'simultaneous'] as const)(
  'checks a Deck search guarded by a resolution-time option for a %s requirement', kind => {
    const mode = clause('mode', { kind: 'choose' }, { phase: 'resolution', choices: [
      { kind: 'option', key: 'mode', optionKeys: ['use'], optionLabels: { use: 'use' } },
    ] });
    const search = { ...findInDeck(namedDeckCard), whenOption: { choiceKey: 'mode', optionKey: 'use' } };
    const requirement: ActivationRequirement = kind === 'process' ? process(search.key)
      : { kind: 'processGroup', order: kind, clauseKeys: [search.key] };
    const effect = definition([mode, search], { timing: responseTiming, activationContract: contract(requirement) });
    for (const cid of [90006, 90007]) {
      const { opened, source } = responseScene([cid]);
      const route = withEffects(opened, effect);
      verify(route, runActivation(route, source, effect), cid === 90006 ? '合法' : '条件を満たさない');
      verifyQuery(route, source, effect, cid === 90006 ? 'can' : 'cannot');
    }
  });

it('uses one resolution-time option across every required process and tries each alternative', () => {
  const mode = clause('mode', { kind: 'choose' }, { phase: 'resolution', choices: [
    { kind: 'option', key: 'mode', optionKeys: ['first', 'second'] },
  ] });
  const searches = [90006, 90007].map((cid, index) => {
    const selector = { ...namedDeckCard, konamiIds: [cid] };
    return { ...findInDeck(selector), key: String(cid), choices: [],
      whenOption: { choiceKey: 'mode', optionKey: index === 0 ? 'first' : 'second' } };
  });
  const { opened, source } = responseScene([90007, 90006]);
  const both = searches.map(row => row.key);
  const requirements: ActivationRequirement[] = [
    { kind: 'processGroup', order: 'simultaneous', clauseKeys: both },
    { kind: 'processGroup', order: 'ordered', clauseKeys: both },
    { kind: 'all', requirements: both.map(process) },
  ];
  for (const requirement of requirements) {
    const effect = definition([mode, ...searches], { timing: responseTiming, activationContract: contract(requirement) });
    const route = withEffects(opened, effect);
    verify(route, runActivation(route, source, effect), '条件を満たさない');
    verifyQuery(route, source, effect, 'cannot');
  }
  const either = definition([mode, ...searches], { timing: responseTiming,
    activationContract: contract({ kind: 'any', requirements: both.map(process) }) });
  for (const cid of [90006, 90007, 90008]) {
    const { opened, source } = responseScene([cid]);
    const route = withEffects(opened, either);
    verify(route, runActivation(route, source, either), cid === 90008 ? '条件を満たさない' : '合法');
    verifyQuery(route, source, either, cid === 90008 ? 'cannot' : 'can');
  }
});

it('checks the declaring clause on its scratch board before using a resolution-time option', () => {
  const search = findInDeck(namedDeckCard);
  const inHand: Selector = { ...namedDeckCard, zones: ['hand'] };
  const mode = clause('mode', { kind: 'choose' }, { phase: 'resolution', choices: [
    selectorChoice('eligible', inHand), { kind: 'option', key: 'mode', optionKeys: ['use'] },
  ] });
  const send = clause('send', { kind: 'move', selector: inHand, to: 'graveyard', reason: 'send',
    cause: 'effect' }, { phase: 'resolution', whenOption: { choiceKey: 'mode', optionKey: 'use' } });
  const requirement: ActivationRequirement = { kind: 'processGroup', order: 'ordered',
    clauseKeys: [search.key, send.key] };
  const { opened, source } = responseScene([90006]);
  for (const declaresAfterSearch of [false, true]) {
    const rows = declaresAfterSearch ? [search, mode, send] : [mode, search, send];
    const effect = definition(rows, { timing: responseTiming, activationContract: contract(requirement) });
    const route = withEffects(opened, effect);
    verify(route, runActivation(route, source, effect), declaresAfterSearch ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, declaresAfterSearch ? 'can' : 'cannot');
  }
});

it.each(['process', 'process with option', 'ordered', 'simultaneous'] as const)(
  'requires the second card choice of a search (%s)', kind => {
    const second = { ...namedDeckCard, konamiIds: [90007] };
    const mode = { kind: 'option', key: 'mode', optionKeys: ['use'] } as const;
    const search = { ...findInDeck(namedDeckCard), subjectChoice: 'first', choices: [
      ...(kind === 'process' ? [] : [mode]),
      selectorChoice('first', namedDeckCard), selectorChoice('second', second),
    ] };
    const later = clause('later', { kind: 'move', selector: { side: 'actor', zones: ['hand'], konamiIds: [90006] },
      to: 'graveyard', reason: 'send', cause: 'effect' }, { phase: 'resolution',
      whenOption: { choiceKey: mode.key, optionKey: 'use' } });
    const group = kind === 'ordered' || kind === 'simultaneous';
    const requirement: ActivationRequirement = group
      ? { kind: 'processGroup', order: kind, clauseKeys: [search.key, later.key] } : process(search.key);
    const effect = definition(group ? [search, later] : [search],
      { timing: responseTiming, activationContract: contract(requirement) });
    for (const hasSecond of [false, true]) {
      const { opened, source } = responseScene([90006, 90006, ...(hasSecond ? [90007] : [])]);
      const spare = opened.state.cards.find(card => card.location.zone === 'deck' && card.identity.kind === 'known'
        && card.identity.konamiId === 90006)!;
      const route = withEffects(prepareCard(opened, spare.instanceId, { zone: 'hand', player: 'self' }), effect);
      const attempt = runActivation(route, source, effect);
      verify(route, attempt, hasSecond ? '合法' : '条件を満たさない');
      verifyQuery(route, source, effect, hasSecond ? 'can' : 'cannot');
      expect(route.state).toEqual(attempt.before);
    }
  });

it.each(['ordered', 'simultaneous'] as const)(
  'reveals and adds the same Deck selection (%s)', order => {
    const chosen = selectorChoice('chosen', namedDeckCard);
    const pick = clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [chosen] });
    const reveal = clause('reveal', { kind: 'reveal', selector: namedDeckCard },
      { phase: 'resolution', subjectChoice: chosen.key });
    const add = { ...findInDeck(namedDeckCard), subjectChoice: chosen.key, choices: [] };
    const effect = definition([pick, reveal, add], { timing: responseTiming, activationContract: contract({
      kind: 'processGroup', order, clauseKeys: [reveal.key, add.key],
    }) });
    for (const cid of [90006, 90007]) {
      const { opened, source } = responseScene([cid]);
      const route = withEffects(opened, effect);
      const before = structuredClone(route.state);
      const legal = cid === 90006;
      if (legal) {
        const card = at(route.state.cards.find(row => row.location.zone === 'deck')!);
        const trial = applyOperations(route.state, [
          { kind: 'reveal', card, toPlayer: 'opponent' },
          { kind: 'move', card, to: { zone: 'hand', player: 'self' }, reason: 'addToHand', cause: 'effect' },
        ], { catalog: route.catalog, actor: 'self', evaluator: '7', nodeId: 'node:reveal-and-add' });
        expect(trial.ok && trial.value.cards.find(row => row.instanceId === card.instanceId)?.location.zone)
          .toBe('hand');
      }
      verify(route, runActivation(route, source, effect), legal ? '合法' : '条件を満たさない');
      verifyQuery(route, source, effect, legal ? 'can' : 'cannot');
      expect(route.state).toEqual(before);
    }
  });

it('checks every simultaneous reveal against the exact choice used by the move', () => {
  const either = { ...namedDeckCard, konamiIds: [90006, 90007] };
  const pick = clause('pick', { kind: 'choose' },
    { phase: 'resolution', choices: [selectorChoice('chosen', either)] });
  const reveal = clause('reveal', { kind: 'reveal', selector: namedDeckCard },
    { phase: 'resolution', subjectChoice: 'chosen' });
  const { opened, source } = responseScene([90006, 90007]);
  for (const cid of [90006, 90007]) {
    const selector = { ...either, konamiIds: [cid] };
    const other = clause('other-reveal', { kind: 'reveal', selector, recipient: 'actor' },
      { phase: 'resolution', subjectChoice: 'chosen' });
    const add = { ...findInDeck(selector), subjectChoice: 'chosen', choices: [] };
    const entries = [pick, reveal, other, add];
    for (const keys of [[reveal.key, other.key], [add.key, other.key, reveal.key]]) {
      const effect = definition(entries, { timing: responseTiming, activationContract: contract({
        kind: 'processGroup', order: 'simultaneous', clauseKeys: keys,
      }) });
      const route = withEffects(opened, effect);
      verify(route, runActivation(route, source, effect), cid === 90006 ? '合法' : '条件を満たさない');
      verifyQuery(route, source, effect, cid === 90006 ? 'can' : 'cannot');
    }
  }
  const add = { ...findInDeck(either), subjectChoice: 'chosen', choices: [] };
  const distinct = definition([pick, reveal, add], { timing: responseTiming, activationContract: contract({
    kind: 'distinctProcesses', clauseKeys: [reveal.key, add.key],
  }) });
  const route = withEffects(opened, distinct);
  verify(route, runActivation(route, source, distinct), '条件を満たさない');
  verifyQuery(route, source, distinct, 'cannot');
});

it('allows revealing a shared summon material and refuses spending that material twice', () => {
  const field: Selector = { side: 'actor', zones: ['monster'] };
  const pick = clause('pick', { kind: 'choose' },
    { phase: 'resolution', choices: [selectorChoice('chosen', field)] });
  const reveal = clause('reveal', { kind: 'reveal', selector: field },
    { phase: 'resolution', subjectChoice: 'chosen' });
  const summons = [90006, 90007].map(cid => clause(String(cid), {
    kind: 'summon', method: 'special', selector: { ...namedDeckCard, konamiIds: [cid] },
    materials: { choiceKey: 'chosen', to: 'graveyard' },
  }, { phase: 'resolution' }));
  const { opened, source } = responseScene([90006, 90007]);
  for (const count of [1, 2]) {
    const entries = [reveal, ...summons.slice(0, count)];
    const effect = definition([pick, ...entries], { timing: responseTiming, activationContract: contract({
      kind: 'processGroup', order: 'simultaneous', clauseKeys: entries.map(row => row.key),
    }) });
    const route = withEffects(opened, effect);
    verify(route, runActivation(route, source, effect), count === 1 ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, count === 1 ? 'can' : 'cannot');
  }
});

it('validates negation and movement of one activation target on the simultaneous starting board', () => {
  const field: Selector = { side: 'actor', zones: ['monster'] };
  const choose = clause('pick', { kind: 'choose' }, { phase: 'activation', choices: [
    { ...selectorChoice('chosen', field), kind: 'targets' },
  ] });
  const negate = clause('negate', { kind: 'negateInstance', selector: field, duration: 'endOfTurn' },
    { phase: 'resolution', subjectChoice: 'chosen' });
  const send = clause('send', { kind: 'move', selector: field, to: 'graveyard', reason: 'send', cause: 'effect' },
    { phase: 'resolution', subjectChoice: 'chosen' });
  const effect = definition([choose, negate, send], { timing: responseTiming, activationContract: contract({
    kind: 'processGroup', order: 'simultaneous', clauseKeys: [send.key, negate.key],
  }) });
  const { opened, source } = responseScene([]);
  const other = opened.opening.hand[1].card.instanceId;
  const route = withEffects(prepareCard(opened, other, { ...fieldMonster(1), face: 'down', position: 'defense' }), effect);
  for (const target of [source, other]) {
    const selected = { kind: 'targets', choiceKey: 'chosen', cards: [target] } as const;
    const attempt = runActivation(route, source, effect, question =>
      question.kind === 'targets' ? select(target) : undefined, [{
        clauseKey: choose.key, phase: 'activation', status: 'applied', choices: [selected], operations: [],
      }]);
    verify(route, attempt, target === source ? '合法' : '条件を満たさない');
  }
  verifyQuery(route, source, effect, 'can');
});

it('assigns distinct cards to overlapping choices of a clause and retains its non-subject choice', () => {
  const either = { ...namedDeckCard, konamiIds: [90006, 90007] };
  const search = { ...findInDeck(either), subjectChoice: 'first',
    choices: [selectorChoice('first', either), selectorChoice('second', namedDeckCard)] };
  const later = clause('later', { kind: 'move', selector: either, to: 'graveyard', reason: 'send', cause: 'effect' },
    { phase: 'resolution', subjectChoice: 'second' });
  for (const shape of ['process', 'ordered', 'simultaneous'] as const) {
    const requirement: ActivationRequirement = shape === 'process' ? process(search.key)
      : { kind: 'processGroup', order: shape, clauseKeys: [search.key, later.key] };
    const effect = definition([search, later], { timing: responseTiming, activationContract: contract(requirement) });
    for (const deck of [[90006], [90006, 90006], [90006, 90007]]) {
      const { opened, source } = responseScene(deck);
      const route = withEffects(opened, effect);
      verify(route, runActivation(route, source, effect), deck.length === 2 ? '合法' : '条件を満たさない');
      verifyQuery(route, source, effect, deck.length === 2 ? 'can' : 'cannot');
    }
    if (shape !== 'process') {
      const { opened, source } = responseScene([90006, 90007, 90007]);
      const route = withEffects(withRestriction(opened, source, namedDeckCard, 'move', true), effect);
      verify(route, runActivation(route, source, effect), '条件を満たさない');
      verifyQuery(route, source, effect, 'cannot');
    }
  }
});

it('counts interchangeable cards once across two mandatory choices after unnamed draws', () => {
  const hand = { side: 'actor', zones: ['hand'], konamiIds: [90002] } as const;
  const send = clause('send', { kind: 'move', selector: hand, to: 'graveyard', reason: 'send', cause: 'effect' },
    { phase: 'resolution', subjectChoice: 'first', choices: [selectorChoice('first', hand), selectorChoice('second', hand)] });
  const effect = definition([send], { timing: responseTiming, activationContract: contract(process(send.key)) });
  for (const deck of [[90002, 90003, 90003], [90002, 90002, 90003]]) {
    const { opened, source } = responseScene(deck);
    const cleared = opened.opening.hand.slice(1).reduce((route, row) =>
      prepareCard(route, row.card.instanceId, { zone: 'graveyard', player: 'self' }), opened);
    const candidates = cleared.state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
    const results = candidates.map((_, i) => ({ kind: 'unknown' as const, resultId: `instance:draw-${i}` as const, candidates }));
    const state = valueOf(applyOperations(cleared.state, [{ kind: 'draw', player: 'self', results }],
      { nodeId: 'node:draw', evaluator: '7', catalog: cleared.catalog }));
    const route = withEffects({ ...cleared, state }, effect);
    const enough = deck.filter(cid => cid === 90002).length === 2;
    verify(route, runActivation(route, source, effect), enough ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, enough ? 'can' : 'cannot');
  }
});

it('requires a material choice even when the summon subject can be empty', () => {
  const { opened, source } = responseScene([]);
  const field = { side: 'actor', zones: ['monster'], konamiIds: [90003] } as const;
  const subject = { side: 'actor', zones: ['hand'], konamiIds: [90006] } as const;
  const summon = clause('summon', { kind: 'summon', method: 'special', selector: subject,
    materials: { choiceKey: 'material', to: 'graveyard' } }, { phase: 'resolution', subjectChoice: 'monster',
    choices: [{ ...selectorChoice('monster', subject), minimum: 0 }, selectorChoice('material', field)] });
  const effect = definition([summon], { timing: responseTiming, activationContract: contract(process(summon.key)) });
  const material = opened.opening.hand[2].card.instanceId;
  for (const hasMaterial of [false, true]) {
    const route = withEffects(hasMaterial ? prepareCard(opened, material, fieldMonster(1)) : opened, effect);
    verify(route, runActivation(route, source, effect), hasMaterial ? '合法' : '条件を満たさない');
    verifyQuery(route, source, effect, hasMaterial ? 'can' : 'cannot');
  }
});
