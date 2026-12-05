import { expect, it } from 'vitest';
import { applyNode, applyOperations, introduceHandCard, queryResponseEligibility, type ActiveRestriction,
  type ClauseOutcome, type GameState, type IdentityLayout, type InstanceId,
  type Location } from '../../src/core';
import { evaluateNode } from '../../src/core/history/applyNode';
import { observeInstances } from '../../src/core/operations/deckObservations';
import { getLayouts, projectCards } from '../../src/core/state/identityLayouts';
import { projectCandidates } from '../../src/core/state/layoutBounds';
import { commitMoveDraft } from '../../src/moves';
import { activation } from '../core/helpers/historyNodes';
import { inspectAction } from './chainScene';
import { clause, definition, reference, select, selectorChoice, withEffects } from './draftScene';
import { play } from './routeChoices';
import { scene } from './scene';

const timing = { phases: ['main1'], opportunity: 'response' } as const;
const window = { kind: 'afterProcedure', id: 'window:hidden-cost' } as const;
const source = { instanceId: 'instance:reply', location: { zone: 'hand', player: 'opponent' },
  owner: 'opponent', identity: { kind: 'known', konamiId: 90007 }, knownTo: ['opponent'] } as const;
const resultId = 'instance:hidden-cost';
const banished = { zone: 'banished', player: 'self', face: 'down' } as const;
const hand = { zone: 'hand', player: 'self' } as const;
const graveyard = { zone: 'graveyard', player: 'self' } as const;

function prepareHistories(effect: ReturnType<typeof definition>, first: Location, second: Location,
  secondName = 90008) {
  const session = withEffects(scene([90006, secondName, 90001, 90002, 90003]), effect);
  const [a, b, ...rest] = session.state.cards;
  const seed: GameState = { ...session.state, window, cards: [
    { ...a, location: first }, { ...b, location: second },
    ...rest.map(card => card.location.zone === 'hand' ? { ...card, location: graveyard } : card),
    source,
  ] };
  const base = getLayouts(seed, 'actual')[0];
  const original = { ...base, bindings: base.bindings.map((row, i) =>
    i === 0 ? [resultId] as const : row) };
  const swapped = { ...original, domains: [original.domains[1], original.domains[0],
    ...original.domains.slice(2)] };
  const histories = [original, swapped];
  const origins = [a, b].map(card => card.instanceId);
  function makeBoard(actual: IdentityLayout, actorView = histories): GameState {
    const state: GameState = { ...seed,
      identitySources: seed.cards.map(({ instanceId, owner, identity }) =>
        ({ instanceId, owner: owner!, identity })),
      layouts: { self: [actual], actual: [actual], opponent: actorView },
      cards: [{ ...seed.cards[0], instanceId: resultId }, ...seed.cards.slice(1)],
    };
    projectCards(state, { actual: actual.domains, self: actual.domains,
      opponent: projectCandidates(actorView) });
    return state;
  }
  return { session, histories, makeBoard, origins };
}

function makeActivation(state: GameState, effect: ReturnType<typeof definition>,
  clauses: ClauseOutcome[]) {
  const node = activation(state, 'pay-hidden-cost', source, 'opponent');
  const pin = reference(effect);
  return { ...node, versions: { ...node.versions, definitions: [pin] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: pin } }, clauses };
}

function draftActivation(session: ReturnType<typeof prepareHistories>['session'], state: GameState,
  payment: InstanceId = resultId) {
  const draftSession = { ...session, state };
  const { draft } = inspectAction(draftSession, { kind: 'activation', source: source.instanceId,
    actor: 'opponent' }, question => {
    if (question.kind === 'cards' || question.kind === 'operand' || question.kind === 'targets') {
      return select(question.candidates.find(row => row.card?.instanceId === payment)?.id
        ?? payment);
    }
  });
  return commitMoveDraft(draftSession, draft);
}

it.each(['banished', 'monster'] as const)(
  'refuses to use an identity revealed by a face-down %s payment to announce a target', zone => {
    const first: Location = zone === 'banished' ? banished : { zone, player: 'self',
      controller: 'self', slot: 0, occurrenceId: 'occurrence:first', face: 'down', position: 'defense' };
    const second: Location = first.zone === 'monster'
      ? { ...first, slot: 1, occurrenceId: 'occurrence:second' } : first;
    const selector = { side: 'other', zones: [zone], face: 'down' } as const;
    const cost = clause('cost', { kind: 'move', cause: 'cost', reason: 'send', to: 'graveyard',
      selector }, { choices: [selectorChoice('payment', selector)] });
    const pick = clause('pick', { kind: 'choose' }, { choices: [{
      ...selectorChoice('target', { side: 'other', zones: ['graveyard'], konamiIds: [90006] }),
      kind: 'targets',
    }] });
    const effect = definition([cost, pick], { timing, konamiId: 90007 });
    const { session, histories, makeBoard } = prepareHistories(effect, first, second,
      zone === 'monster' ? 90007 : 90008);
    const executable = makeActivation(makeBoard(histories[0]), effect, [
      { clauseKey: 'cost', phase: 'activation', status: 'applied',
        choices: [{ kind: 'cards', choiceKey: 'payment', cards: [resultId] }],
        operations: [{ kind: 'move', cause: 'cost', reason: 'send',
          card: { instanceId: resultId, location: first }, to: graveyard }] },
      { clauseKey: 'pick', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'targets', choiceKey: 'target', cards: [resultId] }] },
    ]);
    for (const [index, actual] of histories.entries()) {
      const state = makeBoard(actual);
      const before = structuredClone(state);
      for (const intent of ['commit', 'replay'] as const) {
        expect(applyNode(state, executable, session.catalog, intent)).toMatchObject({
          ok: false, status: '情報不足',
          diagnostic: { code: 'selector-fact-unknown', factKey: 'conditionCards' },
        });
      }
      const rejudged = evaluateNode(state, executable, session.catalog, 'rejudge');
      expect(rejudged).toMatchObject({ ok: false, status: '情報不足',
        diagnostic: { code: 'selector-fact-unknown' } });
      const observed: string[] = [];
      expect(evaluateNode(state, executable, session.catalog, 'rejudge', undefined, undefined,
        (_, __, choice) => { if (choice) observed.push(choice.choiceKey); })).toEqual(rejudged);
      expect(observed).toEqual(['payment', 'target']);
      const originIssue = { ok: false, status: '情報不足', diagnostic: {
        code: 'deck-choice-origin-unknown', path: ['clauses', 1, 'choices', 0], reason: 'origin',
      } } as const;
      expect(evaluateNode(state, executable, session.catalog, 'rejudge', undefined, undefined,
        (index) => index === 1 ? originIssue : undefined)).toMatchObject(originIssue);
      const old = { ...executable, versions: { ...executable.versions, evaluator: '6' } };
      expect(applyNode(state, old, session.catalog, 'replay')).toMatchObject(index === 0
        ? { ok: true, judgment: { status: '合法' } }
        : { ok: false, status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' } });
      expect(draftActivation(session, state)).toMatchObject({
        kind: 'refusal', diagnostic: { status: '情報不足', code: 'selector-fact-unknown' },
      });
      expect(queryResponseEligibility(state, window, effect, session.catalog,
        { player: 'opponent', source }).kind).toBe('undecidable');
      expect(state).toEqual(before);
    }
  });

it.each(['target', 'restriction', 'named restriction', 'named cost', 'common target'] as const)(
  'uses the opponent’s view of an ordinary Set to check a %s', variant => {
    const selector = { side: 'other', zones: ['spellTrap'], face: 'down' } as const;
    const payment = variant === 'named cost' ? { ...selector, konamiIds: [90002] } : selector;
    const cost = clause('cost', { kind: 'move', cause: 'cost', reason: 'send', to: 'graveyard',
      selector: payment }, { choices: [selectorChoice('payment', payment)] });
    const target = clause('pick', { kind: 'choose' }, { choices: [{
      ...selectorChoice('target', { side: 'other', zones: ['graveyard'],
        ...(variant === 'target' && { konamiIds: [90002] }) }),
      kind: 'targets',
    }] });
    const usesTarget = variant === 'target' || variant === 'common target';
    const restrictsPayment = variant === 'restriction' || variant === 'named restriction';
    const effect = definition(usesTarget ? [cost, target] : [cost],
      { timing, konamiId: 90007 });
    const initial = withEffects(scene(), effect);
    const spell = initial.state.cards[2];
    const trap = initial.state.cards[3];
    const restriction: ActiveRestriction = { id: 'restriction:set', player: 'opponent',
      source: spell, startsAt: 'node:restrict', definition: { key: 'keep-copy',
        starts: 'activation', duration: 'endOfTurn', action: 'move',
        forbidden: variant === 'restriction' ? { ...selector, relation: 'effectSource' }
          : { ...selector, konamiIds: [90002] } } };
    for (const original of [spell, trap]) {
      const id = original.instanceId;
      const route = play(initial, { kind: 'procedure', procedure: 'spellTrapSet' },
        { source: id, slot: 0 });
      const state = { ...route.state };
      introduceHandCard(state, source);
      if (restrictsPayment) state.restrictions = [restriction];
      const slot = state.cards.findIndex(card => card.instanceId === id);
      const card = state.cards[slot];
      const candidates = getLayouts(state, 'opponent').flatMap(layout => layout.domains[slot]);
      expect(candidates).toEqual(expect.arrayContaining([spell.instanceId, trap.instanceId]));
      const pendulum = initial.state.cards.find(row =>
        row.identity.kind === 'known' && row.identity.konamiId === 90008)!;
      expect(candidates).not.toContain(pendulum.instanceId);
      const executable = makeActivation(state, effect, [
        { clauseKey: 'cost', phase: 'activation', status: 'applied',
          choices: [{ kind: 'cards', choiceKey: 'payment', cards: [id] }],
          operations: [{ kind: 'move', cause: 'cost', reason: 'send',
            card: { instanceId: id, location: card.location }, to: graveyard }] },
        ...(usesTarget ? [{ clauseKey: 'pick', phase: 'activation', status: 'applied',
          operations: [], choices: [{ kind: 'targets', choiceKey: 'target', cards: [id] }] }] as const
          : []),
      ]);
      const known = { ...state, players: { ...state.players } };
      expect(observeInstances(known, card, [id], ['opponent'])).toBe(true);
      for (const board of [state, known]) {
        const before = structuredClone(board);
        const feasible = (board === state ? candidates : [id]).map(candidate =>
          variant === 'common target' || (candidate === spell.instanceId) !== restrictsPayment);
        const status = feasible.every(Boolean) ? '合法'
          : feasible.some(Boolean) ? '情報不足' : '条件を満たさない';
        const code = board === state ? 'selector-fact-unknown'
          : restrictsPayment ? 'restriction-violated' : 'selector-mismatch';
        for (const intent of ['commit', 'replay'] as const) {
          expect(applyNode(board, executable, route.catalog, intent)).toMatchObject(status === '合法'
            ? { ok: true, judgment: { status } } : { ok: false, status, diagnostic: { code } });
        }
        const draft = draftActivation(route, board, id);
        expect(draft).toMatchObject(status === '合法' ? { kind: 'complete' }
          : board === state ? { kind: 'refusal', diagnostic: { status, code } }
          : { kind: 'refusal', diagnostic: { status } });
        const query = queryResponseEligibility(board, board.window!, effect, route.catalog,
          { player: 'opponent', source });
        expect(query.kind).toBe(status === '合法' ? 'can' : 'undecidable');
        expect(board).toEqual(before);
      }
    }
  });

it.each([
  { zone: 'spellTrap', possible: [2, 3], forbidden: [90004] },
  { zone: 'fieldSpell', possible: [1, 4], forbidden: [90002, 90003] },
] as const)('allows an ordinary Set payment from $zone under a restriction on the other zone’s cards',
  ({ zone, possible, forbidden }) => {
    const selector = { side: 'other', zones: [zone], face: 'down' } as const;
    const cost = clause('cost', { kind: 'move', cause: 'cost', reason: 'send', to: 'graveyard',
      selector }, { choices: [selectorChoice('payment', selector)] });
    const effect = definition([cost], { timing, konamiId: 90007 });
    const session = withEffects(scene([90001, 90004, 90002, 90003, 90004]), effect);
    const candidates = possible.map(index => session.state.cards[index].instanceId);
    for (const id of candidates) {
      const route = play(session, { kind: 'procedure', procedure: 'spellTrapSet' },
        { source: id, slot: 0 });
      const state = { ...route.state };
      introduceHandCard(state, source);
      const slot = state.cards.findIndex(card => card.instanceId === id);
      expect(state.cards[slot].location.zone).toBe(zone);
      const restriction: ActiveRestriction = { id: 'restriction:other-set-zone',
        player: 'opponent', source: session.state.cards[0], startsAt: 'node:restrict',
        definition: { key: 'other-set-zone', starts: 'activation', duration: 'endOfTurn',
          action: 'move', forbidden: { ...selector, konamiIds: forbidden } } };
      const executable = makeActivation(state, effect, [
        { clauseKey: 'cost', phase: 'activation', status: 'applied',
          choices: [{ kind: 'cards', choiceKey: 'payment', cards: [id] }],
          operations: [{ kind: 'move', cause: 'cost', reason: 'send',
            card: { instanceId: id, location: state.cards[slot].location }, to: graveyard }] },
      ]);
      for (const board of [state, { ...state, restrictions: [restriction] }]) {
        const before = structuredClone(board);
        for (const intent of ['commit', 'replay'] as const) {
          expect(applyNode(board, executable, route.catalog, intent))
            .toMatchObject({ ok: true, judgment: { status: '合法' } });
        }
        expect(draftActivation(route, board, id).kind).toBe('complete');
        expect(queryResponseEligibility(board, board.window!, effect, route.catalog,
          { player: 'opponent', source }).kind).toBe('can');
        expect(board).toEqual(before);
      }
      const viewedIds = getLayouts(state, 'opponent').flatMap(layout => layout.domains[slot]);
      expect([...new Set(viewedIds)].sort()).toEqual([...candidates].sort());
    }
  });

it('keeps an ordinary Set candidate when its Spell subtype is unknown', () => {
  const initial = scene();
  const fieldSpell = initial.state.cards[4];
  const unknownSpell = initial.state.cards[2];
  expect(unknownSpell.identity).toMatchObject({ kind: 'known', konamiId: 90002 });
  const catalog = { ...initial.catalog, cards: initial.catalog.cards.map(card =>
    [90002, 90004].includes(card.konamiId) ? { ...card, isFieldSpell: undefined } : card) };
  const route = play({ ...initial, catalog }, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: fieldSpell.instanceId, slot: 0 });
  expect(route.state.cards[4].location.zone).toBe('fieldSpell');
  const possible = getLayouts(route.state, 'opponent').flatMap(layout => layout.domains[4]);
  expect(possible).toEqual(expect.arrayContaining([fieldSpell.instanceId, unknownSpell.instanceId]));
  expect(possible).not.toContain(initial.state.cards[3].instanceId);
});

it('limits the public card kind observation to current ordinary Sets', () => {
  const initial = scene();
  const slot = 2;
  const { instanceId } = initial.state.cards[slot];
  const pendulum = initial.state.cards.find(row =>
    row.identity.kind === 'known' && row.identity.konamiId === 90008)!;
  const current = play(initial, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: instanceId, slot: 0 }).nodes.at(-1)!.executable;
  const old = { ...current, versions: { ...current.versions, evaluator: '6' } };
  const replayed = applyNode(initial.state, old, initial.catalog, 'replay');
  expect(replayed.ok && getLayouts(replayed.value, 'opponent')[0].domains[slot])
    .toContain(pendulum.instanceId);
  const effectPlacement = current.clauses[0].operations.map(operation =>
    operation.kind === 'move' ? { ...operation, cause: 'effect' as const } : operation);
  const placed = applyOperations(initial.state, effectPlacement,
    { catalog: initial.catalog, nodeId: current.id, actor: 'self', phase: 'resolution' });
  expect(placed.ok && getLayouts(placed.value, 'opponent')[0].domains[slot])
    .toContain(pendulum.instanceId);
});

it('refuses an ordinary Set when its public observation contradicts the recorded view [V83.setKnowledge.observeOrdinarySet.failOperation.Sdcf1df07726d62c4]', () => {
  const initial = scene();
  const slot = 2;
  const card = initial.state.cards[slot];
  const pendulum = initial.state.cards.find(row =>
    row.identity.kind === 'known' && row.identity.konamiId === 90008)!;
  const node = play(initial, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: card.instanceId, slot: 0 }).nodes.at(-1)!.executable;
  const state = { ...initial.state, cards: initial.state.cards.map((row, i) =>
    i === slot ? { ...row, possibleInstances: { ...card.possibleInstances!,
      opponent: [pendulum.instanceId] } } : row) };
  const before = structuredClone(state);
  expect(applyNode(state, node, initial.catalog)).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'observation-invalid' },
  });
  expect(state).toEqual(before);
});

it('checks each blind discard restriction against the identity and aliases of the same assignment [V83.restrictions.checkRestrictions.failUnknownFact.S8ed07b5c7ee433a2]', () => {
  const cost = clause('cost', { kind: 'move', cause: 'cost', reason: 'discard', to: 'graveyard',
    selector: { side: 'other', zones: ['hand'] } });
  const effect = definition([cost], { timing, konamiId: 90007 });
  const { session, histories, makeBoard, origins } = prepareHistories(effect, hand, banished);
  const executable = makeActivation(makeBoard(histories[0]), effect, [
    { clauseKey: 'cost', phase: 'activation', status: 'applied', choices: [],
      operations: [{ kind: 'move', cause: 'cost', reason: 'discard',
        card: { instanceId: resultId, location: hand }, to: graveyard }] },
  ]);
  const rules: ActiveRestriction[] = origins.map((instanceId, index) => ({
    id: instanceId, startsAt: 'node:lock', player: 'opponent', source: { instanceId, location: hand },
    definition: { key: 'copy-move-limit', starts: 'activation', duration: 'endOfTurn',
      action: 'move', forbidden: { side: 'other', zones: ['hand'], relation: 'effectSource',
        konamiIds: [[90006, 90008][index]] } },
  }));
  const crossedRule = { ...rules[0], definition: { ...rules[0].definition,
    forbidden: { ...rules[0].definition.forbidden, konamiIds: [90008] } } };
  const nameOnlyRules = rules.map(rule => ({
    ...rule, definition: { ...rule.definition,
      forbidden: { ...rule.definition.forbidden, relation: undefined } },
  }));
  for (const restrictions of [[], [crossedRule], rules.slice(0, 1), rules,
    nameOnlyRules.slice(0, 1), nameOnlyRules]) {
    const blocked = histories.map(layout => {
      const [original] = layout.domains[0];
      const cid = original === origins[0] ? 90006 : 90008;
      return restrictions.some(rule => (!rule.definition.forbidden.relation
        || rule.source.instanceId === original)
        && rule.definition.forbidden.konamiIds?.includes(cid));
    });
    const status = blocked.every(Boolean) ? '条件を満たさない'
      : blocked.some(Boolean) ? '情報不足' : '合法';
    for (const order of [histories, [...histories].reverse()]) {
      for (const actual of histories) {
        const state = { ...makeBoard(actual, order), restrictions };
        const before = structuredClone(state);
        const draft = draftActivation(session, state);
        const code = status === '情報不足' ? 'selector-fact-unknown' : 'restriction-violated';
        const expected = status === '合法' ? { ok: true, judgment: { status } }
          : { ok: false, status, diagnostic: { code } };
        expect(applyNode(state, executable, session.catalog)).toMatchObject(expected);
        expect(applyNode(state, executable, session.catalog, 'replay')).toMatchObject(expected);
        expect(draft).toMatchObject(status === '合法' ? { kind: 'complete' }
          : { kind: 'refusal', diagnostic: { status, code } });
        const answer = queryResponseEligibility(state, window, effect, session.catalog,
          { player: 'opponent', source });
        expect(answer.kind).toBe(status === '合法' ? 'can' : 'undecidable');
        expect(state).toEqual(before);
      }
    }
  }
});
