import { expect, it } from 'vitest';
import { applyOperations, createInitialState, decodeCatalog } from '../../src/core';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';
import {
  apply, context, decodeOperation, expectFailure, faceUpExtra, graveyard, hand, monster, move, openBoard, summon,
} from './helpers/reducerBoards';

it('rejects the altered node:wildbow without its recorded overlay', () => {
  const state = createInitialState(zoodiacArchive.openings[0]);
  const normal = zoodiacArchive.nodes[0].executable.clauses[0].operations[0];
  const xyz = zoodiacArchive.nodes.find(node => node.executable.id === 'node:wildbow')!.executable;
  const original = xyz.clauses[0].operations[0];
  if (original.kind !== 'summon') throw new Error('expected the excerpt summon');
  const board = apply(state, normal);
  // 素材の欠落だけを検査できるように、空いている枠でも試す。
  for (const to of [original.to, monster(original.card, 1)]) {
    const result = applyOperations(board, [{ ...original, to, materials: [] }], { ...context, nodeId: xyz.id });
    expect(result).toMatchObject({ ok: false, status: 'ルール上不可能',
      diagnostic: { code: 'summon-materials-missing', nodeId: xyz.id, path: ['operations', 0, 'materials'] } });
  }
});

it('forbids moving either way across the side deck boundary', () => {
  const state = openBoard();
  const side = state.cards.find(card => card.location.zone === 'side')!;
  for (const operation of [move(side, hand, 'addToHand', 'effect'), summon(side, monster(side), 'special'),
    move(state.cards[0], side.location, 'return', 'effect')]) {
    expectFailure(state, [operation], 'side-deck-in-duel');
  }
});

it('checks ownership and Extra Deck identity on return', () => {
  const state = openBoard();
  const card = state.cards[0];
  const otherField = { ...monster(card), controller: 'opponent', player: 'opponent' } as const;
  const field = apply(state, summon(card, otherField, 'special'));
  for (const zone of ['hand', 'deck'] as const) {
    expectFailure(field, [move(field.cards[0], { zone, player: 'opponent' }, 'return', 'effect')], 'destination-owner-mismatch');
    expect(apply(field, move(field.cards[0], { zone, player: 'self' }, 'return', 'effect')).cards[0].location.zone).toBe(zone);
  }
  const extra = state.cards.find(card => card.location.zone === 'extra')!;
  const summoned = apply(field, summon(extra, monster(extra, 1), 'special'));
  const source = summoned.cards.find(card => card.instanceId === extra.instanceId)!;
  for (const to of [hand, { zone: 'deck', player: 'self' }, faceUpExtra] as const) {
    expectFailure(summoned, [move(source, to, 'return', 'effect')], 'return-destination-invalid');
  }
  expect(apply(summoned, move(source, extra.location, 'return', 'effect')).cards.find(card => card.instanceId === source.instanceId)?.location).toEqual(extra.location);
});

it('rejects a spell summon, a non-Xyz host and an unreleased tribute', () => {
  const state = openBoard();
  const [base, target] = state.cards;
  expectFailure(state, [summon(state.cards[4], monster(state.cards[4]), 'normal')], 'summon-type-invalid');
  const placement = monster(base);
  const field = apply(state, summon(base, placement, 'special'));
  const host = { instanceId: base.instanceId, occurrenceId: placement.occurrenceId };
  expectFailure(field, [{ kind: 'attach', card: target, host }], 'material-host-type-invalid');
  expectFailure(field, [summon(target, monster(target, 1), 'normal', [
    { card: field.cards[0], to: { ...placement, slot: 2 } },
  ])], 'summon-material-invalid');
});

it('enforces intrinsic move actions before applying their destinations', () => {
  const state = openBoard();
  const field = apply(state, summon(state.cards[0], monster(state.cards[0]), 'special'));
  for (const reason of ['discard', 'addToHand', 'banish', 'return'] as const) {
    expectFailure(field, [move(field.cards[0], graveyard, reason, 'effect')], 'move-action-invalid');
  }
  for (const reason of ['discard', 'release', 'destroy', 'send', 'material'] as const) {
    expectFailure(field, [move(field.cards[0], hand, reason, 'effect')], 'move-action-invalid');
  }
});

it('allows the final payment and rejects continuation within or after the transaction', () => {
  const state = openBoard();
  const next = summon(state.cards[0], monster(state.cards[0]), 'normal');
  for (const player of ['self', 'opponent'] as const) {
    const payment = { kind: 'payLifePoints', amount: 8000, player } as const;
    const ended = apply(state, payment);
    expect(ended.players[player].lifePoints).toBe(0);
    expectFailure(ended, [next], 'duel-ended');
    expectFailure(state, [payment, next], 'duel-ended', 'ルール上不可能', 1);
  }
});

it.each(['fusion', 'synchro', 'link', 'xyz'] as const)('requires procedure materials for %s', method => {
  const state = openBoard();
  const extra = state.cards.find(card => card.location.zone === 'extra')!;
  expectFailure(state, [summon(extra, monster(extra), method)], 'summon-materials-missing');
});

it('records a material-free Special Summon treated as an Xyz Summon', () => {
  const state = openBoard();
  const extra = state.cards.find(card => card.location.zone === 'extra')!;
  const action = { kind: 'summon', method: 'special', treatedAs: 'xyz',
    selector: { zones: ['extra'], side: 'actor' } } as const;
  const effect = { konamiId: 90003, effectKey: 'count-as-xyz', printedLabel: null, domain: 'spellTrap', revision: '1',
    timing: { phases: ['main1'], opportunity: 'open' }, conditions: [], usage: [], evidenceIds: [],
    clauses: [{ key: 'recruit', capability: 'supported', phase: 'resolution', isMandatory: true,
      choices: [], evidenceId: 'synthetic', action }] };
  const catalog = decodeCatalog(JSON.parse(JSON.stringify({ ...context.catalog, cards: context.catalog.cards.map(card =>
    card.konamiId === 90003 ? { ...card, effects: [effect] } : card) })));
  if (!catalog.ok) throw new Error(catalog.diagnostic.reason);
  const clause = catalog.value.cards.find(card => card.konamiId === 90003)!.effects[0].clauses[0];
  if (clause.capability !== 'supported' || clause.action.kind !== 'summon') throw new Error('expected summon');
  expect(clause.action).toStrictEqual(action);
  if (!clause.action.treatedAs) throw new Error('expected a recorded summon treatment');
  const record = { ...summon(extra, monster(extra), clause.action.method), treatedAs: clause.action.treatedAs };
  const result = applyOperations(state, [decodeOperation(record)], { ...context, catalog: catalog.value });
  if (!result.ok) throw new Error(result.diagnostic.reason);
  expect(result.value.cards.find(card => card.instanceId === extra.instanceId)?.location).toEqual(record.to);
  // @ts-expect-error 不正な組み合わせを型と再生の両方で拒む。
  expectFailure(state, [{ ...record, method: 'xyz', treatedAs: 'xyz' }], 'summon-type-invalid');
  expectFailure(state, [{ ...record, treatedAs: 'fusion' }], 'summon-type-invalid');
});

it('requires known summon and material host properties', () => {
  const initial = openBoard();
  const catalog = { cards: [], evidence: [] };
  const missing = { ...context, catalog };
  const card = initial.cards[0];
  const extra = initial.cards.find(card => card.location.zone === 'extra')!;
  const to = monster(extra);
  const field = apply(initial, summon(extra, to, 'special'));
  const host = { instanceId: extra.instanceId, occurrenceId: to.occurrenceId };
  for (const [board, operation, code] of [
    [initial, summon(card, monster(card), 'normal'), 'summon-type-unknown'],
    [field, { kind: 'attach', card, host }, 'material-host-type-unknown'],
    [field, move({ ...extra, location: to }, hand, 'return', 'effect'), 'extra-deck-type-unknown'],
  ] as const) {
    expect(applyOperations(board, [operation], missing)).toMatchObject({ ok: false, status: '情報不足', diagnostic: { code } });
  }
});

it.each(['xyz', 'fusion', 'synchro', 'link'] as const)('returns a %s monster to its owner’s face-down Extra Deck', type => {
  const state = openBoard();
  const extra = state.cards.find(card => card.location.zone === 'extra')!;
  const catalog = { ...context.catalog, cards: context.catalog.cards.map(card => card.konamiId === 90101
    ? { ...card, attributes: { monsterTypes: [type] } } : card) };
  const placement = { ...monster(extra), controller: 'opponent', player: 'opponent' } as const;
  const enter = summon(extra, placement, 'special');
  const source = { instanceId: extra.instanceId, location: placement };
  expect(applyOperations(state, [enter, move(source, hand, 'return', 'effect')], { ...context, catalog }))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'return-destination-invalid' } });
  const valid = applyOperations(state, [enter, move(source, extra.location, 'return', 'effect')], { ...context, catalog });
  if (!valid.ok) throw new Error(valid.diagnostic.reason);
  expect(valid.value.cards.find(card => card.instanceId === extra.instanceId)?.location).toEqual(extra.location);
});

it('releases a Pendulum tribute to the face-up Extra Deck before occupying its slot', () => {
  const state = openBoard();
  const pendulum = state.cards[2];
  const field = apply(state, summon(pendulum, monster(pendulum), 'special'));
  const target = state.cards[1];
  const tribute = field.cards[2];
  expectFailure(field, [summon(target, monster(target), 'normal', [{ card: tribute, to: graveyard }])],
    'pendulum-must-enter-extra');
  const result = apply(field, summon(target, monster(target), 'normal', [{ card: tribute, to: faceUpExtra }]));
  expect(result.cards[2].location).toEqual(faceUpExtra);
  expect(result.players.self.normalSummonsRemaining).toBe(0);
});

it('accepts explicit effect-directed transfers to the other hand and deck', () => {
  const state = openBoard();
  const card = state.cards[0];
  const otherDeck = { zone: 'deck', player: 'opponent' } as const;
  const otherHand = { zone: 'hand', player: 'opponent' } as const;
  for (const transfer of [move(card, otherDeck, 'place', 'effect'), move(card, otherHand, 'addToHand', 'effect')]) {
    expect(apply(state, decodeOperation(transfer)).cards[0]).toMatchObject({ owner: 'self', location: transfer.to });
    expectFailure(state, [{ ...transfer, cause: 'rule' }], 'destination-owner-mismatch');
  }
});
