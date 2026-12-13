import { expect, it } from 'vitest';
import { applyOperations, checkMoveRules, decodeCatalog } from '../../src/core';
import type { DeckVersion, FieldPlacement, Location, MoveReason, SummonMethod } from '../../src/core';
import { partialDeck, start } from './helpers/openingDecks';
import {
  apply, context, decodeOperation, expectFailure, faceUpExtra, graveyard, hand, monster, move, openBoard, specify, summon,
} from './helpers/reducerBoards';

it('checks main monster slots, including a completely full side of the field', () => {
  const state = openBoard();
  const monsters = [...state.cards.slice(0, 4), state.cards.find(card => card.location.zone === 'deck')!];
  const full = apply(state, ...monsters.map((card, index) => summon(card, monster(card, index), 'special')));
  const extra = state.cards.find(card => card.location.zone === 'extra')!;
  for (let slot = 0; slot < 5; slot++) {
    expectFailure(full, [summon(extra, monster(extra, slot), 'special')], 'field-slot-occupied');
  }
  for (const slot of [-1, 5]) {
    expectFailure(full, [summon(extra, monster(extra, slot), 'special')], 'field-slot-invalid');
  }
  const enemy = { ...monster(extra, 0), player: 'opponent', controller: 'opponent' } as const;
  expect(apply(full, summon(extra, enemy, 'special')).cards.find(card => card.instanceId === extra.instanceId)?.location)
    .toEqual(enemy);
});

it('shares both Extra Monster Zones across controllers and keeps them separate from the Extra Deck', () => {
  const state = openBoard();
  const [first, second] = state.cards.filter(card => card.location.zone === 'extra');
  expect(first.location).toEqual({ ...faceUpExtra, face: 'down' });
  const field = { zone: 'extraMonster', slot: 0, face: 'up', position: 'attack', controller: 'self',
    occurrenceId: monster(first).occurrenceId } as const;
  const occupied = apply(state, summon(first, field, 'special'));
  const placed = occupied.cards.find(card => card.instanceId === first.instanceId)!;
  const defense = { ...field, position: 'defense' } as const;
  const turned = apply(occupied, move(placed, defense, 'place', 'rule'));
  expect(turned.cards.find(card => card.instanceId === first.instanceId)?.location).toEqual(defense);
  expectFailure(occupied, [move(placed, { ...defense, slot: 1 }, 'place', 'rule')], 'move-action-invalid');
  const other = { ...field, controller: 'opponent', occurrenceId: monster(second).occurrenceId } as const;
  expectFailure(occupied, [summon(second, other, 'special')], 'field-slot-occupied');
  expectFailure(occupied, [summon(second, { ...other, slot: 2 }, 'special')], 'field-slot-invalid');
  const both = apply(occupied, summon(second, { ...other, slot: 1 }, 'special'));
  expect(both.cards.filter(card => card.location.zone === 'extraMonster')).toHaveLength(2);
  expect(both.cards.filter(card => card.location.zone === 'extra')).toHaveLength(0);
  const pendulum = both.cards[2];
  const withPendulum = apply(both, summon(pendulum, monster(pendulum), 'special'));
  const released = apply(withPendulum, move(withPendulum.cards[2], faceUpExtra, 'release', 'cost'));
  expect(released.cards[2].location).toEqual(faceUpExtra);
  expect(released.cards.filter(card => card.location.zone === 'extraMonster')).toHaveLength(2);
});

it.each([0, 4])('shares Pendulum slot %i with its spell/trap slot', slot => {
  const state = openBoard();
  const card = state.cards[2];
  const scale = { zone: 'spellTrap', slot, player: 'self', controller: 'self', face: 'up',
    occurrenceId: monster(card).occurrenceId, position: 'pendulum' } as const;
  const occupied = apply(state, move(card, scale, 'place', 'effect'));
  const spell = state.cards[4];
  const spellSlot = { ...scale, occurrenceId: monster(spell).occurrenceId, position: 'spellTrap' } as const;
  const faceDown = { ...scale, face: 'down' } as const;
  const invalid = expectFailure(state, [move(card, faceDown, 'place', 'effect')], 'field-slot-invalid');
  expect(invalid.detail).toBe(JSON.stringify(faceDown));
  expect(invalid.reason).toContain('左端か右端');
  expect(invalid.reason).toContain('表側');
  expect(invalid.reason).not.toContain('{');
  const set = apply(state, move(spell, { ...spellSlot, face: 'down' }, 'place', 'effect'));
  expectFailure(set, [move(card, scale, 'place', 'effect')], 'field-slot-occupied');
  expectFailure(occupied, [move(spell, spellSlot, 'place', 'effect')], 'field-slot-occupied');
  expectFailure(state, [move(card, { ...scale, slot: 2 }, 'place', 'effect')], 'field-slot-invalid');
  expectFailure(state, [move(spell, { ...spellSlot, slot: 5 }, 'place', 'effect')], 'field-slot-invalid');
  expectFailure(occupied, [move(occupied.cards[2], graveyard, 'destroy', 'effect')], 'pendulum-must-enter-extra');
});

it('preserves field position, face and link arrows, and checks the field spell slot', () => {
  const state = openBoard();
  const spell = state.cards[4];
  const field = { zone: 'fieldSpell', player: 'self', controller: 'self', face: 'down',
    position: 'spellTrap', occurrenceId: monster(spell).occurrenceId } as const;
  const occupied = apply(state, move(spell, field, 'place', 'effect'));
  expect(occupied.cards[4].location).toEqual(field);
  const second = state.cards[0];
  expectFailure(occupied, [move(second, { ...field, occurrenceId: monster(second).occurrenceId }, 'place', 'effect')],
    'field-slot-occupied');
  const arrows = ['top', 'bottomLeft'];
  const linked = decodeCatalog({ ...context.catalog, cards: context.catalog.cards.map(card =>
    card.konamiId === 90101 ? { ...card, attributes: { kinds: ['monster'], monsterTypes: ['link'], linkArrows: arrows } } : card) });
  if (!linked.ok) throw new Error(linked.diagnostic.reason);
  const extra = state.cards.find(card => card.location.zone === 'extra')!;
  const to: FieldPlacement = { zone: 'extraMonster', slot: 1, position: 'attack', face: 'up',
    controller: 'self', occurrenceId: monster(extra).occurrenceId };
  const result = applyOperations(occupied, [summon(extra, to, 'special')], { ...context, catalog: linked.value });
  if (!result.ok) throw new Error(result.diagnostic.reason);
  const instance = result.value.cards.find(card => card.instanceId === extra.instanceId)!;
  if (instance.identity.kind !== 'known') throw new Error('expected catalog identity');
  const { konamiId } = instance.identity;
  expect(linked.value.cards.find(definition => definition.konamiId === konamiId)?.attributes.linkArrows).toEqual(arrows);
  expect(instance.location).toEqual(to);
});

it('distinguishes face-up and face-down banishment and reconciles both deck views on movement', () => {
  const state = openBoard();
  const card = state.cards.find(entry => entry.location.zone === 'deck')!;
  const down = { zone: 'banished', player: 'self', face: 'down' } as const;
  const up = { ...down, face: 'up' } as const;
  const removed = apply(state, move(card, down, 'banish', 'effect'));
  const getCard = (board: typeof state) => board.cards.find(entry => entry.instanceId === card.instanceId)!;
  expect(getCard(removed).location).toEqual(down);
  expectFailure(removed, [move({ ...card, location: up }, hand, 'return', 'effect')], 'instance-not-in-origin');
  const returned = apply(removed, move(getCard(removed), card.location, 'return', 'effect'));
  for (const [player, view] of Object.entries(returned.players.self.deckKnowledgeByViewer)) {
    expect(view.unordered.filter(id => id === card.instanceId), player).toHaveLength(1);
  }
  expect(returned.players.self.remainingDeckCount).toBe(state.players.self.remainingDeckCount);
  expect(getCard(apply(returned, move(card, up, 'banish', 'effect')))).toMatchObject({ location: up, knownTo: ['self', 'opponent'] });
});

it('keeps the occurrence on a change of control and the owner on a change of hand', () => {
  const state = openBoard();
  const card = state.cards[0];
  const first = monster(card);
  const field = apply(state, summon(card, first, 'normal'));
  const otherSide = { ...first, player: 'opponent', controller: 'opponent' } as const;
  const controlled = apply(field, move(field.cards[0], otherSide, 'place', 'effect'));
  expect(controlled.cards[0]).toMatchObject({ owner: 'self', location: otherSide });
  expectFailure(field, [move(field.cards[0], { ...otherSide, occurrenceId: 'occurrence:other' }, 'place', 'effect')],
    'field-occurrence-invalid');
  expectFailure(controlled, [move(controlled.cards[0], { zone: 'graveyard', player: 'opponent' }, 'destroy', 'effect')],
    'destination-owner-mismatch');
  const otherHand = { zone: 'hand', player: 'opponent' } as const;
  const exchanged = apply(state, move(card, otherHand, 'addToHand', 'effect'));
  expect(exchanged.cards[0]).toMatchObject({ owner: 'self', location: otherHand, knownTo: ['self', 'opponent'] });
});

it('keeps the fifth argument to checkMoveRules as the cause for a Pendulum Extra Deck placement', () => {
  const pendulum = openBoard().cards[2];
  expect(checkMoveRules(pendulum, faceUpExtra, 'place', context.catalog, 'effect')).toBeUndefined();
});

it.each(['destroy', 'release', 'material'] satisfies MoveReason[])(
  'requires a face-up Extra Deck destination for a field Pendulum monster moved by %s', reason => {
    const state = openBoard();
    const pendulum = state.cards[2];
    const onField = apply(state, summon(pendulum, monster(pendulum), 'normal'));
    const source = onField.cards[2];
    const cause = reason === 'material' ? 'summonMaterial' : 'effect';
    for (const to of [graveyard, { ...faceUpExtra, face: 'down' }] satisfies Location[]) {
      expectFailure(onField, [move(source, to, reason, cause)], 'pendulum-must-enter-extra');
    }
    expect(apply(onField, move(source, faceUpExtra, reason, cause)).cards[2].location).toEqual(faceUpExtra);
    expect(apply(state, move(pendulum, graveyard, 'release', 'cost')).cards[2].location).toEqual(graveyard);
    expectFailure(state, [move(pendulum, faceUpExtra, 'release', 'cost')], 'extra-deck-destination-invalid');
  });

it('uses anonymous Pendulum attributes and reports the missing type when it is unknown', () => {
  const deck: DeckVersion = { ...partialDeck, entries: { ...partialDeck.entries, main: [
    { attributes: { monsterTypes: ['pendulum'] }, copies: 1, certainty: 'exact' },
    { attributes: { kinds: ['monster'], monsterTypes: ['effect'] }, copies: 1, certainty: 'exact' },
    { attributes: { kinds: ['spell', 'trap'] }, copies: 3, certainty: 'exact' },
  ] } };
  const state = start(deck, specify([0, 1, 2, 2, 2].map(entryIndex => ({ kind: 'entry', entryIndex })))).state;
  const [known, unknown, spell] = state.cards;
  const slot = { zone: 'spellTrap', slot: 2, controller: 'self', player: 'self', face: 'down',
    position: 'spellTrap', occurrenceId: monster(spell).occurrenceId } as const;
  const field = apply(state, summon(known, monster(known), 'special'), summon(unknown, monster(unknown, 1), 'special'),
    move(spell, slot, 'place', 'effect'));
  expectFailure(field, [move(field.cards[0], graveyard, 'destroy', 'effect')], 'pendulum-must-enter-extra');
  const diagnostic = expectFailure(field, [move(field.cards[1], graveyard, 'destroy', 'effect')], 'pendulum-type-unknown', '情報不足');
  expect(diagnostic.detail).toBe(unknown.instanceId);
  expect(apply(field, move(field.cards[2], graveyard, 'destroy', 'effect')).cards[2].location).toEqual(graveyard);
});

it('distinguishes a partial effect tag from a complete non-Pendulum type list', () => {
  const deck: DeckVersion = { ...partialDeck, entries: { ...partialDeck.entries, main: [
    { attributes: { monsterTypes: ['effect'], hasCompleteMonsterTypes: true }, copies: 5, certainty: 'exact' },
  ] } };
  const anonymous = start(deck, specify(Array.from({ length: 5 }, () => ({ kind: 'entry', entryIndex: 0 })))).state;
  for (const opening of [openBoard(), anonymous]) {
    const card = opening.cards[0];
    const field = apply(opening, summon(card, monster(card), 'normal'));
    expect(apply(field, move(field.cards[0], graveyard, 'destroy', 'effect')).cards[0].location).toEqual(graveyard);
  }
});

it.each(['normal', 'special', 'fusion', 'synchro', 'xyz', 'link', 'pendulum', 'ritual'] satisfies SummonMethod[])(
  'replays a recorded %s method', method => {
    const initial = openBoard();
    const state = apply(initial, ...initial.cards.slice(0, 2).map((card, slot) => summon(card, monster(card, slot), 'special')));
    const isFromExtra = ['fusion', 'synchro', 'xyz', 'link'].includes(method);
    const card = isFromExtra ? state.cards.find(card => card.location.zone === 'extra')! : state.cards[2];
    if (card.identity.kind !== 'known') throw new Error('expected a catalog card');
    const { konamiId } = card.identity;
    const catalog = decodeCatalog({ ...context.catalog, cards: context.catalog.cards.map(definition =>
      definition.konamiId === konamiId && (isFromExtra || method === 'ritual')
        ? { ...definition, attributes: { kinds: ['monster'], monsterTypes: [method] } } : definition) });
    if (!catalog.ok) throw new Error(catalog.diagnostic.reason);
    const to = monster(card, 2);
    const host = { instanceId: card.instanceId, occurrenceId: to.occurrenceId };
    const destination: Location = method === 'xyz' ? { zone: 'material', host } : graveyard;
    const materials = isFromExtra || method === 'ritual' ? state.cards.slice(0, 2).map(material =>
      ({ card: { instanceId: material.instanceId, location: material.location }, to: destination })) : [];
    const operation = decodeOperation(summon(card, to, method, materials));
    const result = applyOperations(state, [operation], { ...context, catalog: catalog.value });
    if (!result.ok) throw new Error(result.diagnostic.reason);
    expect(result.value.cards.find(entry => entry.instanceId === card.instanceId)?.location).toEqual(to);
    expect(result.value.players.self.normalSummonsRemaining).toBe(method === 'normal' ? 0 : 1);
  });

it('rejects an ordinary place into an Extra Monster Zone', () => {
  const state = openBoard();
  const card = state.cards[0];
  const field = apply(state, summon(card, monster(card), 'normal'));
  const to = { zone: 'extraMonster', slot: 0, position: 'attack', face: 'up',
    controller: 'self', occurrenceId: monster(card).occurrenceId } as const;
  expectFailure(field, [move(field.cards[0], to, 'place', 'effect')], 'move-action-invalid');
});
