import { expect, it } from 'vitest';
import { decodeGameState, type CardOutcome, type GameState, type InstanceId, type OperationContext, type RecordedOperation } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { hand, move } from '../core/helpers/reducerBoards';
import { scene } from '../moves/scene';
import { preview as evaluate } from './operationAuditScene';

// These assertions cover the original deck-order and identity-layout operations.
const preview = (state: GameState, operations: readonly RecordedOperation[],
  context?: Partial<OperationContext>) => evaluate(state, operations, { evaluator: '6', ...context });

const deck = { zone: 'deck', player: 'self' } as const;
const getDeck = (state: GameState) => state.cards.filter(card => card.location.zone === 'deck')
  .map(card => card.instanceId);
const draw = (...results: CardOutcome[]) => ({ kind: 'draw', player: 'self', results }) as const;
const specified = (instanceId: InstanceId) => ({ kind: 'specified', instanceId }) as const;
const unknown = (resultId: InstanceId, ...candidates: InstanceId[]) =>
  ({ kind: 'unknown', resultId, candidates }) as const;
const order = (knownTop: InstanceId[] = [], unordered: InstanceId[] = []) =>
  ({ knownTop, unordered, knownBottom: [] });
const shuffle = { kind: 'shuffle', outcome: 'unknown', player: 'self' } as const;

it('checks shuffle inventories, outcome shapes and the private recorded order [V83.applyShuffle.applyShuffle.wrapper.S6471fd69b277ffd7] [V83.applyShuffle.applyShuffle.invalid.1] [V83.applyShuffle.applyShuffle.invalid.2] [V83.applyShuffle.applyShuffle.invalid.3] [V83.applyShuffle.applyShuffle.invalid.5] [V83.applyShuffle.applyShuffle.failDeckOperation.1]', () => {
  const { state } = scene();
  const [first, second] = getDeck(state);
  const sampled = { ...shuffle, outcome: 'sampled', order: order([second, first]) } as const;
  const next = valueOf(preview(state, [sampled]));
  expect(next.players.self.recordedDeckOrder).toEqual(sampled.order);
  for (const viewer of ['self', 'opponent'] as const) {
    expect(next.players.self.deckKnowledgeByViewer[viewer]).toEqual(order([], [first, second]));
  }
  expect(valueOf(preview(next, [draw(specified(second))])).cards.find(card => card.instanceId === second)?.location)
    .toEqual(hand);
  expect(preview(next, [draw(specified(first))])).toMatchObject({ ok: false,
    diagnostic: { code: 'deck-outcome-invalid' } });
  const shuffled = valueOf(preview(next, [shuffle]));
  expect(shuffled.players.self.recordedDeckOrder).toEqual(order([], [first, second]));
  expect(preview(shuffled, [draw(specified(first))]).ok).toBe(true);
  const badOrders: RecordedOperation[] = [
    { ...sampled, order: order([first]) },
    { ...shuffle, order: order([], [first]) },
    { ...shuffle, order: order([], [first, first]) },
    { ...shuffle, order: order([first], [second]) },
    { ...shuffle, order: order([], [first, 'instance:missing']) },
    { ...sampled, order: order([], [first, second]) },
    { ...sampled, order: order([first, 'instance:missing']) },
  ];
  for (const operation of badOrders) {
    expect(preview(state, [operation])).toMatchObject({ ok: false, status: 'ルール上不可能',
      diagnostic: { code: 'shuffle-order-invalid', path: ['operations', 0, 'order'] } });
  }
  expect(preview(state, [{ ...shuffle, player: 'opponent' }])).toMatchObject({ ok: false,
    status: '情報不足', diagnostic: { code: 'deck-size-unknown', path: ['operations', 0] } });
});

it('rejects a shuffle without a feasible starting assignment [V83.applyShuffle.applyShuffle.invalid.4]', () => {
  const { state } = scene();
  const [first, second] = getDeck(state);
  const control = { ...state, players: { ...state.players, self: {
    ...state.players.self, recordedDeckOrder: order([first], [second]),
  } } };
  expect(preview(control, [shuffle]).ok).toBe(true);
  const self = control.players.self;
  const conflict = { ...control, players: { ...control.players, self: { ...self,
    deckKnowledgeByViewer: { ...self.deckKnowledgeByViewer, self: order([second], [first]) },
  } } };
  expect(preview(conflict, [shuffle])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'shuffle-order-invalid', path: ['operations', 0, 'order'] } });
});

it('checks result identities before moving any draw or banish result [V83.takeDeckTop.takeResults.wrapper.Sfd69f14eb36dbc4d] [V83.takeDeckTop.takeOne.failOperation.1] [V83.takeDeckTop.takeOne.failOperation.2] [V83.takeDeckTop.takeOne.failMissingOutcome.1] [V83.takeDeckTop.takeOne.failMissingOutcome.2]', () => {
  const { state } = scene();
  const [first, second] = getDeck(state);
  const result = 'instance:draw-audit';
  const top = valueOf(preview(state, [{ ...shuffle, outcome: 'specified', order: order([first, second]) }]));
  const banish = { kind: 'banishTop', face: 'up', player: 'self', results: [specified(second)] } as const;
  const good = valueOf(preview(top, [draw(unknown(result, first)), banish]));
  expect(good.players.self.remainingDeckCount).toBe(0);
  expect(good.cards.find(card => card.instanceId === result)?.location).toEqual(hand);
  expect(good.cards.find(card => card.instanceId === second)?.location)
    .toEqual({ zone: 'banished', face: 'up', player: 'self' });
  for (const [code, operation] of [
    ['result-id-used', draw(unknown(first, first))],
    ['deck-outcome-invalid', draw(unknown(result, first, first))],
    ['deck-outcome-invalid', draw(unknown(result, state.cards[0].instanceId))],
    ['deck-outcome-invalid', draw(unknown(result, first, state.cards[0].instanceId))],
    ['deck-outcome-invalid', draw(specified(second))],
  ] as const) {
    expect(preview(top, [operation])).toMatchObject({ ok: false, status: 'ルール上不可能',
      diagnostic: { code, path: ['operations', 0, 'results', 0] } });
  }
});

it('changes only the affected player’s deck count and knowledge on a draw and return [V83.relocateCard.commitLocation.wrapper.S381b1e1cc26b68d3]', () => {
  const { state } = scene();
  const [first, second] = state.cards.filter(card => card.location.zone === 'deck').map((card, index) => ({
    identity: card.identity, instanceId: `instance:opposing-deck-${index}` as const,
    owner: 'opponent' as const, knownTo: [],
    location: { zone: 'deck', player: 'opponent' } as const,
  }));
  const opponentOrder = order([first.instanceId], [second.instanceId]);
  const self = { ...state.players.self, recordedDeckOrder: state.players.self.deckKnowledgeByViewer.self };
  const opponentState = { ...state.players.opponent, remainingDeckCount: 2, recordedDeckOrder: opponentOrder,
    deckKnowledgeByViewer: { self: opponentOrder, opponent: opponentOrder } };
  const board = { ...state, cards: [...state.cards, first, second], players: { self, opponent: opponentState } };
  const operation = { ...draw(specified(first.instanceId)), player: 'opponent' } as const;
  const afterDraw = preview(board, [operation]);
  expect(afterDraw).toMatchObject({ ok: true, value: { players: { self: board.players.self, opponent: {
    remainingDeckCount: 1, recordedDeckOrder: order([], [second.instanceId]),
    deckKnowledgeByViewer: { self: order([], [second.instanceId]), opponent: order([], [second.instanceId]) },
  } } } });
  const destination = { zone: 'hand', player: 'opponent' } as const;
  expect(valueOf(afterDraw).cards.find(card => card.instanceId === first.instanceId)?.location).toEqual(destination);
  const sendBack = move({ instanceId: first.instanceId, location: destination }, first.location, 'return', 'effect');
  const returned = valueOf(preview(valueOf(afterDraw), [sendBack]));
  expect(returned.players.self).toEqual(board.players.self);
  const opponent = returned.players.opponent;
  expect(opponent.remainingDeckCount).toBe(2);
  for (const knowledge of [opponent.recordedDeckOrder, ...Object.values(opponent.deckKnowledgeByViewer)]) {
    expect(knowledge).toMatchObject({ knownTop: [], knownBottom: [],
      unordered: expect.arrayContaining([first.instanceId, second.instanceId]) });
    expect(knowledge?.unordered).toHaveLength(2);
  }
});

it('applies the evaluator 6 boundary only to unknown opponent draws and refuses reused IDs [V83.takeDeckTop.takeResults.failDeckOperation.1] [V83.takeDeckTop.takeUnregisteredDraw.failOperation.1]', () => {
  const { state } = scene();
  const operation = { ...draw(unknown('instance:draw-first')), player: 'opponent' } as const;
  for (const evaluator of ['6', '7']) {
    const drawn = valueOf(preview(state, [operation], { evaluator }));
    expect(drawn.players.opponent.remainingDeckCount).toBeNull();
    expect(drawn.cards.at(-1)).toMatchObject({ instanceId: 'instance:draw-first', owner: 'opponent',
      location: { zone: 'hand', player: 'opponent' } });
    expect(preview(drawn, [operation], { evaluator })).toMatchObject({ ok: false,
      status: 'ルール上不可能', diagnostic: { code: 'result-id-used', path: ['operations', 0, 'results', 0] } });
  }
  for (const [input, evaluator, board] of [
    [operation, '5', state],
    [{ ...operation, kind: 'banishTop', face: 'up' }, '7', state],
    [{ ...operation, player: 'self' }, '7', { ...state, players: { ...state.players,
      self: { ...state.players.self, remainingDeckCount: null } } }],
  ] as const) {
    expect(preview(board, [input], { evaluator })).toMatchObject({ ok: false, status: '情報不足',
      diagnostic: { code: 'deck-size-unknown', path: ['operations', 0] } });
  }
});

it('carries an observed draw to only its recipient and distinguishes absence from conflicting observation [V83.deckObservations.applyReveal.wrapper.Sae8449a1df0e4e9f] [V83.deckObservations.applyReveal.failOperation.2] [V83.deckObservations.applyReveal.failOperation.3] [V83.deckObservations.applyReveal.failOperation.5]', () => {
  const { state } = scene();
  const [first, second] = getDeck(state);
  const id = 'instance:blind-draw';
  const drawn = valueOf(preview(state, [draw(unknown(id, first, second))]));
  const reveal = { kind: 'reveal', card: { instanceId: id, location: hand }, toPlayer: 'opponent' } as const;
  expect(preview(drawn, [reveal])).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'observation-missing', path: ['operations', 0, 'observedInstanceId'] } });
  const observed = { ...reveal, observedInstanceId: first };
  const privatelySeen = valueOf(preview(drawn, [{ ...observed, toPlayer: 'self' }]));
  const priorCandidates = drawn.cards.find(card => card.instanceId === id)?.possibleInstances?.opponent;
  expect(priorCandidates).toContain(second);
  expect(privatelySeen.cards.find(card => card.instanceId === id)?.possibleInstances).toMatchObject({
    self: [first], opponent: priorCandidates,
  });
  const next = valueOf(preview(drawn, [observed]));
  expect(next.cards.find(card => card.instanceId === id)?.possibleInstances?.opponent).toEqual([first]);
  expect(preview(next, [{ ...observed, observedInstanceId: second }])).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'observation-invalid', path: ['operations', 0, 'observedInstanceId'] } });
  expect(preview(drawn, [{ ...observed, card: { ...reveal.card, location: deck } }])).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'instance-not-in-origin', path: ['operations', 0] } });
});

it('resolves a deck operand and refuses relocation if a required observer assignment contradicts it [V83.deckObservations.selectLocatedInstance.wrapper.S4f44dfe9800bb663] [V83.relocateCard.commitLocation.failOperation.1]', () => {
  const { state } = scene();
  const [first, second] = getDeck(state);
  const search = move({ instanceId: first, location: deck }, hand, 'addToHand', 'effect');
  const found = valueOf(preview(state, [search]));
  const movement = move({ instanceId: first, location: hand }, { zone: 'graveyard', player: 'self' },
    'send', 'effect');
  expect(valueOf(preview(found, [movement])).cards.find(card => card.instanceId === first)?.location)
    .toEqual(movement.to);
  const handIndex = found.cards.findIndex(card => card.instanceId === first);
  const deckIndex = found.cards.findIndex(card => card.instanceId === second);
  const [actual] = found.layouts!.actual;
  const domains = [...actual.domains];
  [domains[handIndex], domains[deckIndex]] = [domains[deckIndex], domains[handIndex]];
  const contradictory = { ...found, layouts: { ...found.layouts!, opponent: [{ ...actual, domains }] } };
  expect(preview(contradictory, [movement])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'observation-invalid', path: ['operations', 0] } });
});

function cappedDraw() {
  const { state } = scene(undefined, [90008, 90006, 90007]);
  const ids = getDeck(state);
  let board = state;
  for (let index = 0; index < 6; index++) {
    const instanceId = `instance:draw-${index}` as const;
    board = valueOf(preview(board, [draw(unknown(instanceId, ...ids)),
      move({ instanceId, location: hand }, deck, 'return', 'effect'), shuffle]));
  }
  expect(board.limitedViews).toContain('actual');
  const id = 'instance:blind' as const;
  const drawn = valueOf(preview(board, [draw(unknown(id, ...ids))]));
  const drawnIndex = drawn.cards.findIndex(card => card.instanceId === id);
  const [representative] = drawn.layouts!.actual;
  const deckSlots = representative.orders.self.unordered;
  const [actual, omitted] = ids;
  const assignment = [actual, omitted, ids[2]];
  const changedSlots = [drawnIndex, ...deckSlots];
  expect(deckSlots).toHaveLength(2);
  const domains = [...representative.domains];
  for (const [index, slot] of changedSlots.entries()) {
    expect(representative.domains[slot]).toContain(assignment[index]);
    domains[slot] = [assignment[index]];
  }
  expect(drawn.cards[drawnIndex].possibleInstances?.actual).toContain(omitted);
  const capped = { ...drawn, layouts: { ...drawn.layouts!, actual: [{ ...representative, domains }] } };
  return { drawn: capped, id, actual, omitted, remaining: ids.slice(1) };
}

it('retains the owner of a bounded result when a specified shuffle locates its deck slot', () => {
  const { drawn, id } = cappedDraw();
  const returned = valueOf(preview(drawn, [move({ instanceId: id, location: hand }, deck, 'return', 'effect')]));
  const state = { ...returned, resultOwners: returned.resultOwners?.filter(entry => entry.resultId !== id) };
  const rest = getDeck(state).filter(instanceId => instanceId !== id);
  expect(rest).toHaveLength(2);
  const next = valueOf(preview(state, [{ ...shuffle, outcome: 'specified', order: order([id], rest) }]));
  expect(next.resultOwners).toContainEqual({ resultId: id, owner: 'self' });
  expect(next.players.self.recordedDeckOrder?.knownTop).toEqual([id]);
});

it('exposes a face-down deck result to its known owner without revealing its identity to the other player', () => {
  const { state } = scene();
  const [first, second] = getDeck(state);
  const mixed = { ...state, cards: state.cards.map(card => card.instanceId === second
    ? { ...card, owner: 'opponent' as const } : card) };
  const id = 'instance:face-down-owner';
  const banish = { kind: 'banishTop', face: 'down', player: 'self', results: [unknown(id, second)] } as const;
  const result = valueOf(preview(mixed, [banish])).cards.find(card => card.instanceId === id);
  expect(result).toMatchObject({ owner: 'opponent', knownTo: ['opponent'],
    possibleInstances: { actual: [second], opponent: [second], self: expect.arrayContaining([first, second]) },
  });
});

it('distinguishes a missing capped history from an impossible reveal or hand move [V83.deckObservations.applyReveal.failOperation.1] [V83.deckObservations.applyReveal.failOperation.4] [V83.deckObservations.selectLocatedInstance.failOperation.1] [V83.deckObservations.selectLocatedInstance.failOperation.2]', () => {
  const { drawn, id, actual, omitted } = cappedDraw();
  const reveal = { kind: 'reveal', toPlayer: 'opponent' } as const;
  const grave = { zone: 'graveyard', player: 'self' } as const;
  const [possiblyInHand, retainedInHand, missing] = [omitted, actual, 'instance:missing'] as const;
  expect(preview(drawn, [{ ...reveal, card: { instanceId: retainedInHand, location: hand } }]).ok).toBe(true);
  expect(preview(drawn, [{ ...reveal, card: { instanceId: possiblyInHand, location: hand } }])).toMatchObject({
    ok: false, status: '情報不足', diagnostic: { code: 'layout-history-unknown', path: ['operations', 0] } });
  expect(preview(drawn, [{ ...reveal, card: { instanceId: id, location: hand }, observedInstanceId: omitted }]))
    .toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'layout-history-unknown',
      path: ['operations', 0, 'observedInstanceId'] } });
  expect(preview(drawn, [move({ instanceId: retainedInHand, location: hand }, grave, 'discard', 'effect')]).ok).toBe(true);
  expect(preview(drawn, [move({ instanceId: possiblyInHand, location: hand }, grave, 'discard', 'effect')]))
    .toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'layout-history-unknown' } });
  expect(preview(drawn, [move({ instanceId: missing, location: hand }, grave, 'discard', 'effect')]))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'instance-not-in-origin',
      path: ['operations', 0, 'card', 'location'] } });
});

it('distinguishes a discarded deck assignment from a concrete impossibility [V83.applyShuffle.applyShuffle.failOperation.1] [V83.takeDeckTop.failMissingOutcome.failOperation.2] [V83.takeDeckTop.failMissingOutcome.failOperation.1] [V83.takeDeckTop.takeOne.failMissingOutcome.1]', () => {
  const { drawn, actual, omitted, remaining } = cappedDraw();
  const possibleDraw = draw(specified(actual));
  expect(preview(drawn, [draw(specified(omitted))]).ok).toBe(true);
  expect(preview(drawn, [possibleDraw])).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'layout-history-unknown', path: ['operations', 0, 'results', 0] } });
  const possibleShuffle = { ...shuffle, outcome: 'specified', order: order([actual, omitted]) } as const;
  expect(preview(drawn, [possibleShuffle])).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'layout-history-unknown', path: ['operations', 0, 'order'] } });
  expect(preview(drawn, [{ ...possibleShuffle, order: order(remaining) }]).ok).toBe(true);
  const missing = 'instance:missing';
  expect(preview(drawn, [draw(specified(missing))])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'deck-outcome-invalid' } });
  expect(preview({ ...drawn, limitedViews: undefined }, [possibleDraw])).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'deck-outcome-invalid' } });
});

it('distinguishes a deck candidate from a feasible top card [V83.takeDeckTop.takeOne.failMissingOutcome.2] [V83.takeDeckTop.failMissingOutcome.failOperation.2]', () => {
  const { drawn, remaining } = cappedDraw();
  const [candidate, retainedTop] = remaining;
  const [representative] = drawn.layouts!.actual;
  const [otherSlot, topSlot] = representative.orders.self.unordered;
  expect(representative.domains[otherSlot]).toEqual([candidate]);
  expect(representative.domains[topSlot]).toEqual([retainedTop]);
  expect(drawn.cards[topSlot].possibleInstances?.actual).toContain(candidate);

  const topHandle = 'instance:known-top-slot' as const;
  const otherHandle = 'instance:other-slot' as const;
  const cards = drawn.cards.map((card, index) => index === topSlot ? { ...card, instanceId: topHandle }
    : index === otherSlot ? { ...card, instanceId: otherHandle } : card);
  const actual = [{ ...representative, orders: { ...representative.orders,
    self: { knownTop: [topSlot], unordered: [otherSlot], knownBottom: [] } } }];
  const knowledge = order([], [otherHandle, topHandle]);
  const board = { ...drawn, cards, layouts: { ...drawn.layouts!, actual }, players: { ...drawn.players, self: {
    ...drawn.players.self, recordedDeckOrder: order([topHandle], [otherHandle]),
    deckKnowledgeByViewer: { self: knowledge, opponent: knowledge },
  } } };
  const restored = valueOf(decodeGameState(JSON.parse(JSON.stringify(board))));
  const legalDraw = preview(restored, [draw(specified(retainedTop))]);
  expect(legalDraw).toMatchObject({ ok: true, value: { players: { self: { remainingDeckCount: 1 } } } });
  expect(valueOf(legalDraw).cards.find(card => card.instanceId === retainedTop)?.location).toEqual(hand);
  const requested = draw(specified(candidate));
  const path = ['operations', 0, 'results', 0];
  expect(preview(restored, [requested])).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'layout-history-unknown', path } });
  const exact = { ...board, limitedViews: undefined };
  expect(preview(exact, [requested])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'deck-outcome-invalid', path } });
});
