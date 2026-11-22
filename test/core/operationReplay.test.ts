import { expect, it } from 'vitest';
import {
  applyOperations, decodeChainLink, decodeGameState, decodeRecordedOperation,
} from '../../src/core';
import type { RecordedOperation } from '../../src/core';
import {
  apply, context, decodeOperation, expectFailure, graveyard, hand, monster, move, openBoard, summon,
} from './helpers/reducerBoards';

it('commits the entire list or exposes only the failing operation', () => {
  const state = openBoard();
  const parent = structuredClone(state);
  const card = state.cards[0];
  const recruit = state.cards.find(entry => entry.location.zone === 'deck')!;
  const operations: RecordedOperation[] = [
    { kind: 'payLifePoints', player: 'opponent', amount: 500 },
    { kind: 'reveal', card: { instanceId: card.instanceId, location: hand }, toPlayer: 'opponent' },
    summon(card, monster(card), 'normal'), summon(recruit, monster(recruit, 1), 'special'),
  ];
  const result = apply(state, ...operations);
  expect(state).toStrictEqual(parent);
  expect(result.players.opponent.lifePoints).toBe(7500);
  expect(result.players.self).toMatchObject({ remainingDeckCount: 34, normalSummonsRemaining: 0 });
  for (const knowledge of Object.values(result.players.self.deckKnowledgeByViewer)) {
    expect(knowledge.unordered).not.toContain(recruit.instanceId);
  }
  expect(result.cards.map(card => card.instanceId)).toEqual(parent.cards.map(card => card.instanceId));
  const failure = expectFailure(state, [...operations, move(card, graveyard, 'destroy', 'effect')],
    'instance-not-in-origin', 'ルール上不可能', 4);
  expect(failure.path).toEqual(['operations', 4, 'card', 'location']);
  expect(failure.detail).toBe(card.instanceId);
});

it('consumes one Normal Summon after releasing its material and rejects a second', () => {
  const state = openBoard();
  const [tribute, monsterA, monsterB] = state.cards;
  const first = apply(state, summon(tribute, monster(tribute), 'special'));
  const after = apply(first, summon(monsterA, monster(monsterA), 'normal', [
    { card: first.cards[0], to: graveyard },
  ]));
  expect(after.cards[0].location).toEqual(graveyard);
  expect(after.players.self.normalSummonsRemaining).toBe(0);
  expectFailure(after, [summon(monsterB, monster(monsterB, 1), 'normal')], 'normal-summon-exhausted');
});

it('charges the specified player up to the available LP and rejects invalid payments', () => {
  const state = openBoard();
  const payment = { kind: 'payLifePoints', player: 'self', amount: 8000 } as const;
  expect(apply(state, payment).players.self.lifePoints).toBe(0);
  for (const amount of [8001, -1, 0, 0.5]) {
    expectFailure(state, [{ ...payment, amount }], 'life-point-payment-invalid');
  }
});

it('requires both the action and its cause on every recorded move', () => {
  const state = openBoard();
  const operation = move(state.cards[0], graveyard, 'discard', 'cost');
  expect(decodeOperation(operation)).toEqual(operation);
  for (const field of ['reason', 'cause'] as const) {
    const record: Partial<typeof operation> = { ...operation };
    expect(decodeRecordedOperation({ ...record, [field]: undefined })).toMatchObject({
      ok: false, diagnostic: { path: [field] },
    });
  }
  expect(apply(state, operation).cards[0].location).toEqual(graveyard);
});

it('reveals to the named viewer once and preserves off-field activation sources after movement', () => {
  const state = openBoard();
  const { instanceId } = state.cards[0];
  const reveal = { kind: 'reveal', card: { instanceId, location: hand }, toPlayer: 'opponent' } as const;
  const revealed = apply(state, reveal, reveal);
  expect(revealed.cards[0].knownTo).toEqual(['self', 'opponent']);
  expect(state.cards[0].knownTo).toEqual(['self']);
  const paid = apply(revealed, move(reveal.card, graveyard, 'discard', 'cost'));
  for (const board of [state, paid]) {
    const source = { instanceId, location: board.cards[0].location };
    const link = decodeChainLink({ source, id: 'link:a', actor: 'self', committedAt: 'node:a',
      chainId: 'chain:a', number: 1, effect: { konamiId: 90001, effectKey: 'test',
        revision: '1', domain: 'monster', printedLabel: null } });
    if (!link.ok) throw new Error(link.diagnostic.reason);
    expect(link.value.source).toStrictEqual(source);
    expect(link.value.source.location).not.toHaveProperty('occurrenceId');
    const next = apply(board, move(source, { zone: 'banished', player: 'self', face: 'up' }, 'banish', 'effect'));
    expect(next.cards[0].location).not.toEqual(link.value.source.location);
  }
  expectFailure(paid, [reveal], 'instance-not-in-origin');
});

it('retires field occurrences across serialization and replays the same entries deterministically', () => {
  const state = openBoard();
  const first = state.cards[0];
  const to = monster(first);
  const enter = summon(first, to, 'normal');
  const destroy = move({ ...first, location: to }, graveyard, 'destroy', 'effect');
  const departed = apply(state, enter, destroy);
  expect(departed.retiredOccurrences).toEqual([to.occurrenceId]);
  const loaded = decodeGameState(JSON.parse(JSON.stringify(departed)));
  if (!loaded.ok) throw new Error(loaded.diagnostic.reason);
  const returnTo = monster(first, 0, 1);
  const revive = summon(departed.cards[0], returnTo, 'special');
  const returned = apply(loaded.value, revive);
  expect(returned.cards[0]).toMatchObject({ instanceId: first.instanceId, location: returnTo });
  expect(returnTo.occurrenceId).not.toBe(to.occurrenceId);
  expect(apply(state, ...[enter, destroy, revive].map(decodeOperation))).toStrictEqual(returned);
  expectFailure(loaded.value, [{ ...revive, to }], 'field-occurrence-invalid');
  expectFailure(returned, [destroy], 'instance-not-in-origin');
});

it('locates an unsupported operation inside the calling clause and rolls back earlier actions', () => {
  const state = openBoard();
  const operations: RecordedOperation[] = [
    { kind: 'payLifePoints', player: 'self', amount: 250 },
    { kind: 'draw', results: [], player: 'self' },
  ];
  expect(applyOperations(state, operations, { ...context, path: ['clauses', 2, 'operations'] }))
    .toMatchObject({ ok: false, status: '自動判定未対応', diagnostic: {
      code: 'operation-unsupported', detail: 'draw', path: ['clauses', 2, 'operations', 1],
    } });
  expect(state.players.self.lifePoints).toBe(8000);
  for (const operation of [
    { kind: 'shuffle', player: 'self', outcome: 'unknown', order: { knownTop: [], knownBottom: [], unordered: [] } },
    { kind: 'banishTop', player: 'self', face: 'down', results: [] },
    { kind: 'negateEffect', linkId: 'link:a' },
    { kind: 'declareName', player: 'self', historyKey: 'x', konamiId: 1 },
  ] satisfies RecordedOperation[]) {
    expectFailure(state, [operation], 'operation-unsupported', '自動判定未対応');
  }
});

it('preserves existing retired occurrences after a second departure and a later failure', () => {
  const state = openBoard();
  const card = state.cards[0];
  const first = monster(card);
  const parent = apply(state, summon(card, first, 'normal'),
    move({ ...card, location: first }, graveyard, 'destroy', 'effect'));
  const snapshot = structuredClone(parent);
  expect(snapshot.retiredOccurrences).toEqual([first.occurrenceId]);
  const second = monster(card, 0, 1);
  const depart = move({ ...card, location: second }, graveyard, 'destroy', 'effect');
  const result = applyOperations(parent, [summon(parent.cards[0], second, 'special'), depart, depart], context);
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'instance-not-in-origin',
    path: ['operations', 2, 'card', 'location'] } });
  expect(parent).toStrictEqual(snapshot);
});
