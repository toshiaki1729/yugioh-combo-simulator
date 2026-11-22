import { expect, expectTypeOf, it } from 'vitest';
import {
  applyOperations, decodeCatalog, decodeClauseAction, decodeClauseOutcome, decodeRecordedOperation,
} from '../../src/core';
import type { ClauseAction, Evidence, FieldPlacement, RecordedOperation } from '../../src/core';
import { partialDeck, start } from './helpers/openingDecks';
import {
  apply, context, decodeOperation, expectFailure, faceUpExtra, graveyard, hand, monster, move,
  openBoard, specify, summon,
} from './helpers/reducerBoards';

const main = { zone: 'deck', player: 'self' } as const;
const evidence: Evidence = { id: 'replacement', kind: 'application', context: { format: 'OCG' },
  url: 'https://example.invalid/test', sourceRevision: 'test', premises: [], derivedFrom: [], isUnconfirmed: true };

function anonymousOpening() {
  return start(partialDeck, specify(Array.from({ length: 5 }, () => ({ kind: 'unregistered' })))).state;
}

it('requires a known Pendulum property for a scale and permits an ordinary spell in that slot', () => {
  const state = openBoard();
  const [pendulum, spell] = [state.cards[2], state.cards[4]];
  const scale = { zone: 'spellTrap', slot: 0, player: 'self', controller: 'self', face: 'up',
    position: 'pendulum', occurrenceId: monster(pendulum).occurrenceId } as const;
  expect(apply(state, move(pendulum, scale, 'place', 'effect')).cards[2].location).toEqual(scale);
  const spellScale = { ...scale, occurrenceId: monster(spell).occurrenceId };
  expectFailure(state, [move(spell, spellScale, 'place', 'effect')], 'pendulum-scale-type-invalid');
  const banished = apply(state, move(spell, { zone: 'banished', face: 'up', player: 'self' }, 'banish', 'effect'));
  expectFailure(banished, [move(banished.cards[4], spellScale, 'return', 'effect')], 'pendulum-scale-type-invalid');
  const ordinary = { ...spellScale, position: 'spellTrap' } as const;
  expect(apply(state, move(spell, ordinary, 'place', 'effect')).cards[4].location).toEqual(ordinary);
  const unknown = anonymousOpening();
  expectFailure(unknown, [move(unknown.cards[0], scale, 'place', 'effect')], 'pendulum-type-unknown', '情報不足');
});

it('returns an anonymous opening card to its owner’s Main Deck using its origin', () => {
  const state = anonymousOpening();
  const card = state.cards[0];
  const returned = apply(state, decodeOperation(move(card, main, 'return', 'effect')));
  expect(returned.cards[0]).toMatchObject({ identity: { kind: 'anonymous' }, location: main });
  expect(returned.players.self.remainingDeckCount).toBe(state.players.self.remainingDeckCount! + 1);
  expect(apply(returned, move(returned.cards[0], hand, 'return', 'effect')).cards[0].location).toEqual(hand);
  expectFailure(state, [move(card, { ...main, player: 'opponent' }, 'return', 'effect')], 'destination-owner-mismatch');
  expectFailure(state, [move(card, { ...faceUpExtra, face: 'down' }, 'return', 'effect')], 'return-destination-invalid');
});

it('places a known Pendulum card from the hand into the face-up Extra Deck only by effect', () => {
  const state = openBoard();
  const card = state.cards[2];
  const record = move(card, faceUpExtra, 'place', 'effect');
  expect(apply(state, decodeOperation(record)).cards[2].location).toEqual(faceUpExtra);
  for (const cause of ['cost', 'rule', 'summonMaterial'] as const) {
    expectFailure(state, [{ ...record, cause }], 'move-action-invalid');
  }
  expectFailure(state, [{ ...record, to: { ...faceUpExtra, face: 'down' } }], 'move-action-invalid');
  expectFailure(state, [move(state.cards[4], faceUpExtra, 'place', 'effect')], 'extra-deck-destination-invalid');
  const unknown = anonymousOpening();
  expectFailure(unknown, [move(unknown.cards[0], faceUpExtra, 'place', 'effect')], 'pendulum-type-unknown', '情報不足');
  expectFailure(state, [move(card, faceUpExtra, 'release', 'cost')], 'extra-deck-destination-invalid');
});

it('records a redirected discard with separate cost and replacement effect and verifies its basis', () => {
  const state = openBoard();
  const card = state.cards[0];
  const banished = { zone: 'banished', player: 'self', face: 'up' } as const;
  const record = { ...move(card, banished, 'discard', 'cost'),
    replacedBy: { cause: 'effect', evidenceId: evidence.id } } as const;
  const catalog = { ...context.catalog, evidence: [evidence] };
  const clause = { status: 'applied', phase: 'activation', clauseKey: 'cost', choices: [], operations: [record] };
  const decoded = decodeClauseOutcome(JSON.parse(JSON.stringify(clause)));
  if (!decoded.ok) throw new Error(decoded.diagnostic.reason);
  expect(decoded.value.operations).toStrictEqual([record]);
  const result = applyOperations(state, decoded.value.operations, { ...context, catalog });
  if (!result.ok) throw new Error(result.diagnostic.reason);
  expect(result.value.cards[0].location).toEqual(banished);
  expectFailure(state, [record], 'replacement-evidence-missing', '情報不足');
  expectFailure(state, [move(card, banished, 'discard', 'cost')], 'move-action-invalid');
  expect(decodeRecordedOperation({ ...record, replacedBy: { cause: 'effect' } }).ok).toBe(false);
  const field = apply(state, summon(card, monster(card), 'normal'));
  const fromField = { ...record, card: { instanceId: card.instanceId, location: field.cards[0].location } };
  const rejected = applyOperations(field, [fromField], { ...context, catalog });
  expect(rejected).toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'move-action-invalid' } });
  for (const invalid of [{ ...record, to: graveyard }, { ...record, reason: 'banish' },
    { ...record, replacedBy: { cause: 'cost', evidenceId: evidence.id } }]) {
    expect(decodeRecordedOperation(invalid).ok).toBe(false);
  }
  expect(apply(state, move(card, graveyard, 'discard', 'cost')).cards[0].location).toEqual(graveyard);
});

it('Special Summons a trap as a monster using its recorded effect clause', () => {
  const state = openBoard();
  const card = state.cards[4];
  const reference = { konamiId: 90003, effectKey: 'become-monster', printedLabel: null, domain: 'spellTrap', revision: '1' } as const;
  const action = { kind: 'summon', method: 'special', asMonster: 'effect',
    selector: { side: 'actor', zones: ['spellTrap'], relation: 'effectSource' } } as const;
  const clause = { key: 'summon-self', phase: 'resolution', capability: 'supported', isMandatory: true, choices: [],
    evidenceId: evidence.id, action };
  const effect = { ...reference, timing: { phases: ['main1'], opportunity: 'open' }, conditions: [], usage: [], evidenceIds: [],
    clauses: [clause, { ...clause, key: 'ordinary', action: { kind: 'summon', method: 'special', selector: action.selector } }] };
  const catalog = decodeCatalog(JSON.parse(JSON.stringify({ evidence: [evidence], cards: context.catalog.cards.map(entry =>
    entry.konamiId === reference.konamiId ? { ...entry, attributes: { kinds: ['trap'] }, effects: [effect] } : entry) })));
  if (!catalog.ok) throw new Error(catalog.diagnostic.reason);
  const scene = { ...context, catalog: catalog.value };
  const placement: FieldPlacement = { zone: 'spellTrap', player: 'self', controller: 'self', slot: 0,
    face: 'up', position: 'spellTrap', occurrenceId: monster(card).occurrenceId };
  const setup = applyOperations(state, [move(card, placement, 'place', 'effect')], scene);
  if (!setup.ok) throw new Error(setup.diagnostic.reason);
  const ordinary = summon(setup.value.cards[4], monster(card), 'special');
  const record = { ...ordinary, method: 'special', asMonster: { cause: 'effect', effect: reference, clauseKey: 'summon-self' } } as const;
  const decoded = decodeOperation(record);
  expect(decoded).toStrictEqual(record);
  const result = applyOperations(setup.value, [decoded], scene);
  if (!result.ok) throw new Error(result.diagnostic.reason);
  expect(result.value.cards[4]).toMatchObject({ location: record.to, identity: card.identity });
  expect(applyOperations(setup.value, [ordinary], scene)).toMatchObject({ ok: false, diagnostic: { code: 'summon-type-invalid' } });
  expect(applyOperations(state, [summon(card, monster(card), 'normal')], scene)).toMatchObject({ ok: false, diagnostic: { code: 'summon-type-invalid' } });
  const wrong = { ...record, asMonster: { ...record.asMonster, clauseKey: 'missing' } };
  const old = { ...record, asMonster: { ...record.asMonster, effect: { ...reference, revision: 'old' } } };
  for (const unavailable of [wrong, old]) {
    expect(applyOperations(setup.value, [unavailable], scene)).toMatchObject({ ok: false, status: '情報不足',
      diagnostic: { code: 'monster-treatment-unconfirmed', path: ['operations', 0, 'asMonster'] } });
  }
  const noTreatment = { ...record, asMonster: { ...record.asMonster, clauseKey: 'ordinary' } };
  expect(applyOperations(setup.value, [noTreatment], scene)).toMatchObject({ ok: false, diagnostic: { code: 'summon-type-invalid' } });
  const fromHand = { ...summon(card, monster(card), 'special'), asMonster: record.asMonster };
  expect(applyOperations(state, [fromHand], scene)).toMatchObject({ ok: false, diagnostic: { code: 'summon-type-invalid' } });
  expect(decodeRecordedOperation({ ...record, method: 'normal' }).ok).toBe(false);
  expect(decodeClauseAction({ ...action, method: 'normal' }).ok).toBe(false);
});

it('permits summon treatments only on Special Summons in definitions and executable records', () => {
  const selector = { side: 'actor', zones: ['extra'] } as const;
  const state = openBoard();
  const card = state.cards[0];
  const base = summon(card, monster(card), 'special');
  for (const method of ['normal', 'xyz', 'fusion', 'synchro', 'link', 'ritual', 'pendulum'] as const) {
    const action = { kind: 'summon', method, treatedAs: 'xyz', selector } as const;
    const operation = { ...base, method, treatedAs: 'xyz' } as const;
    expectTypeOf<typeof action>().not.toMatchTypeOf<ClauseAction>();
    expectTypeOf<typeof operation>().not.toMatchTypeOf<RecordedOperation>();
    expect(decodeClauseAction(action)).toMatchObject({ ok: false, diagnostic: { path: ['method'] } });
    expect(decodeRecordedOperation(operation)).toMatchObject({ ok: false, diagnostic: { path: ['method'] } });
    expect(decodeClauseOutcome({ status: 'applied', phase: 'resolution', clauseKey: 'k',
      choices: [], operations: [operation] }).ok).toBe(false);
  }
  const action = { kind: 'summon', method: 'special', treatedAs: 'xyz', selector } as const;
  expectTypeOf<typeof action>().toMatchTypeOf<ClauseAction>();
  expect(decodeClauseAction(action)).toEqual({ ok: true, value: action });
});
