import { describe, expect, it } from 'vitest';
import { createInitialState, OPENING_HAND_SIZE } from '../../src/core';
import type { DeckVersion, SpecifiedOpeningRequest } from '../../src/core';
import {
  countKnown, createSeededRandom, expectConserved, expectRecordsDecode, fullDeck, partialDeck,
  spellTrap, start, twelveNamedDeck,
} from './helpers/openingDecks';

const fullSpecified: SpecifiedOpeningRequest = {
  method: 'specified', id: 'opening-full',
  hand: [
    { card: { kind: 'card', konamiId: 90001 }, use: 'available' },
    { card: { kind: 'card', konamiId: 90001 }, use: 'available' },
    { card: { kind: 'card', konamiId: 90002 }, use: 'available' },
    { card: { kind: 'card', konamiId: 90003 }, use: 'reserved' },
    { card: { kind: 'entry', entryIndex: 2 }, use: 'reserved' },
  ],
};

describe('full registration × specified hand', () => {
  const { opening, state } = start(fullDeck, fullSpecified);

  it('puts two copies of one CID in hand as distinct instances and keeps the rest in the deck', () => {
    expect(opening.hand.map(entry => entry.card.instanceId)).toEqual([
      'instance:main-cid-90001-1', 'instance:main-cid-90001-2', 'instance:main-cid-90002-1',
      'instance:main-cid-90003-1', 'instance:main-cid-90003-2',
    ]);
    expect(countKnown(opening.remaining.main, 90001)).toBe(1);
    expect(countKnown(opening.remaining.main, 90002)).toBe(1);
    expect(countKnown(opening.remaining.main, 90003)).toBe(33);
    expect(opening).toMatchObject({
      id: 'opening-full', method: 'specified', deck: { deckId: 'synthetic-full', revision: '1' },
      registeredDeck: { registration: 'full', entries: fullDeck.entries },
    });
    expectConserved(fullDeck, opening, state);
  });

  it('places Extra Deck and side-deck instances outside the main deck', () => {
    const extra = state.cards.filter(card => card.location.zone === 'extra');
    const side = state.cards.filter(card => card.location.zone === 'side');
    expect(extra.map(card => card.instanceId))
      .toEqual(['instance:extra-cid-90101-1', 'instance:extra-cid-90101-2']);
    expect(extra.every(card => card.location.zone === 'extra' && card.location.face === 'down'))
      .toBe(true);
    expect(side.map(card => card.instanceId))
      .toEqual(['instance:side-cid-90201-1', 'instance:side-cid-90002-1']);
  });

  it('marks reserved cards while they stay in hand', () => {
    expect(opening.hand.map(entry => entry.use))
      .toEqual(['available', 'available', 'available', 'reserved', 'reserved']);
    expect(state.reserved).toEqual(['instance:main-cid-90003-1', 'instance:main-cid-90003-2']);
    for (const instanceId of state.reserved) {
      const card = state.cards.find(entry => entry.instanceId === instanceId);
      expect(card?.location).toEqual({ zone: 'hand', player: 'self' });
    }
  });

  it('leaves the deck order unknown and does not draw on the first turn', () => {
    const deckIds = opening.remaining.main.map(card => card.instanceId);
    const knowledge = state.players.self.deckKnowledgeByViewer.self;
    expect(knowledge).toEqual({ knownTop: [], knownBottom: [], unordered: deckIds });
    expect(state.players.self).toMatchObject({ lifePoints: 8000, normalSummonsRemaining: 1 });
    expect(state.players.opponent).toMatchObject({ registeredDeck: null, remainingDeckCount: null });
  });

  it('produces records that decode and recreate the same state', () => {
    expectRecordsDecode(opening, state);
    expect(start(fullDeck, fullSpecified)).toEqual({ opening, state });
  });
});

describe('full registration × random hand', () => {
  const request = { method: 'sampled', id: 'opening-random', random: createSeededRandom(7) } as const;
  const { opening, state } = start(fullDeck, request);

  it('samples five main-deck instances and persists them in the opening record', () => {
    expect(opening.method).toBe('sampled');
    expect(opening.hand).toHaveLength(OPENING_HAND_SIZE);
    expect(opening.hand.every(entry => entry.use === 'available')).toBe(true);
    expect(opening.hand.every(entry => entry.card.instanceId.startsWith('instance:main-')))
      .toBe(true);
    expect(state.reserved).toEqual([]);
    expectConserved(fullDeck, opening, state);
  });

  it('recreates a deep-equal state from the record without a random source', () => {
    expect(createInitialState(opening)).toEqual(state);
    expectRecordsDecode(opening, state);
  });

  it('uses the injected source deterministically', () => {
    const again = start(fullDeck, { ...request, random: createSeededRandom(7) });
    expect(again.opening).toEqual(opening);
    const other = start(fullDeck, { ...request, random: createSeededRandom(8) });
    expect(other.opening.hand).not.toEqual(opening.hand);
  });

  it('never samples more copies than registered nor Extra Deck or side-deck cards', () => {
    const tightDeck: DeckVersion = { ...fullDeck, mainTotal: 6, entries: {
      ...fullDeck.entries, main: [{ konamiId: 90001, copies: 1 }, { konamiId: 90002, copies: 5 }],
    } };
    for (let seed = 1; seed <= 200; seed++) {
      const random = createSeededRandom(seed);
      const sampled = start(tightDeck, { method: 'sampled', id: 'tight', random });
      const hand = sampled.opening.hand.map(entry => entry.card);
      expect(new Set(hand.map(card => card.instanceId)).size).toBe(5);
      expect(countKnown(hand, 90001)).toBeLessThanOrEqual(1);
      expect(countKnown(hand, 90101) + countKnown(hand, 90201)).toBe(0);
      expect(sampled.opening.remaining.main).toHaveLength(1);
    }
  });

  it('marks the requested hand positions as reserved', () => {
    const reserved = start(fullDeck, {
      ...request, random: createSeededRandom(7), reservedHandIndexes: [1, 4],
    });
    expect(reserved.opening.hand.map(entry => entry.use))
      .toEqual(['available', 'reserved', 'available', 'available', 'reserved']);
    expect(reserved.state.reserved)
      .toEqual([opening.hand[1]?.card.instanceId, opening.hand[4]?.card.instanceId]);
  });
});

describe('partial registration', () => {
  it('yields 28 anonymous main-deck instances for 40 cards with 12 registered copies', () => {
    const konamiIds = [90001, 90002, 90003, 90004, 90004];
    const hand = konamiIds.map(konamiId =>
      ({ card: { kind: 'card', konamiId } as const, use: 'available' as const }));
    const { opening, state } = start(twelveNamedDeck, { method: 'specified', id: 'twelve', hand });
    const anonymous = opening.remaining.main.filter(card => card.identity.kind === 'anonymous');
    expect(anonymous).toHaveLength(28);
    expect(new Set(anonymous.map(card => card.instanceId)).size).toBe(28);
    expect(anonymous[0]?.instanceId).toBe('instance:main-unregistered-1');
    expect(anonymous.map(card => card.identity))
      .toEqual(Array(28).fill({ kind: 'anonymous', attributes: {} }));
    expectConserved(twelveNamedDeck, opening, state);
  });
});

describe('partial registration × specified hand', () => {
  const request: SpecifiedOpeningRequest = {
    method: 'specified', id: 'opening-partial',
    hand: [
      { card: { kind: 'card', konamiId: 90001 }, use: 'available' },
      { card: { kind: 'entry', entryIndex: 1 }, use: 'available' },
      ...[1, 2, 3].map(() => ({ card: { kind: 'unregistered' } as const, use: 'reserved' as const })),
    ],
  };
  const { opening, state } = start(partialDeck, request);

  it('carries the known attributes of an anonymous slot on its instance', () => {
    const cost = opening.hand[1]?.card;
    expect(cost).toEqual({
      instanceId: 'instance:main-entry-2-1', owner: 'self',
      identity: { kind: 'anonymous', attributes: spellTrap },
    });
    const inDeck = opening.remaining.main.find(card => card.instanceId === 'instance:main-entry-2-2');
    expect(inDeck?.identity).toEqual({ kind: 'anonymous', attributes: spellTrap });
    expect(opening.remaining.main.filter(card => card.instanceId.includes('unregistered')))
      .toHaveLength(35 - 3);
  });

  it('keeps the three unknown reserved cards in hand', () => {
    expect(state.reserved).toEqual([
      'instance:main-unregistered-1', 'instance:main-unregistered-2', 'instance:main-unregistered-3',
    ]);
    const inHand = state.cards.filter(card => card.location.zone === 'hand');
    expect(inHand.map(card => card.instanceId)).toEqual(opening.hand.map(entry => entry.card.instanceId));
    expect(opening.registeredDeck).toEqual({ registration: 'partial', entries: partialDeck.entries });
    expectConserved(partialDeck, opening, state);
    expectRecordsDecode(opening, state);
  });
});

describe('partial registration × random hand', () => {
  it('samples registered, anonymous and unregistered instances and recreates the state', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const random = createSeededRandom(seed);
      const { opening, state } = start(partialDeck, { method: 'sampled', id: 'partial', random });
      const hand = opening.hand.map(entry => entry.card);
      expect(countKnown(hand, 90001)).toBeLessThanOrEqual(2);
      expect(countKnown(hand, 90002)).toBeLessThanOrEqual(1);
      expect(countKnown(hand, 90101) + countKnown(hand, 90201)).toBe(0);
      const slots = hand.filter(card => card.instanceId.startsWith('instance:main-entry-2-'));
      expect(slots.map(card => card.identity))
        .toEqual(slots.map(() => ({ kind: 'anonymous', attributes: spellTrap })));
      expectConserved(partialDeck, opening, state);
      expect(createInitialState(opening)).toEqual(state);
    }
    const { opening, state } = start(partialDeck,
      { method: 'sampled', id: 'partial', random: createSeededRandom(3) });
    expectRecordsDecode(opening, state);
  });
});
