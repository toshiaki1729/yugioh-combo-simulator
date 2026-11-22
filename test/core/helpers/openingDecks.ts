import { expect } from 'vitest';
import { createInitialState, decodeGameState, decodeOpening, startOpening } from '../../../src/core';
import type {
  CardInstance, DeckVersion, GameState, Opening, OpeningRequest, RandomSource,
} from '../../../src/core';

const context = { format: 'MD' } as const;
type PartialDeck = Extract<DeckVersion, { registration: 'partial' }>;

export const spellTrap = { kinds: ['spell', 'trap'] } as const;

export const fullDeck: Extract<DeckVersion, { registration: 'full' }> = {
  deckId: 'synthetic-full', revision: '1', context, registration: 'full', mainTotal: 40,
  entries: {
    main: [
      { konamiId: 90001, copies: 3 }, { konamiId: 90002, copies: 2 },
      { konamiId: 90003, copies: 35 },
    ],
    extra: [{ konamiId: 90101, copies: 2 }],
    side: [{ konamiId: 90201, copies: 1 }, { konamiId: 90002, copies: 1 }],
  },
};

export const twelveNamedDeck: PartialDeck = {
  deckId: 'synthetic-twelve', revision: '1', context, registration: 'partial', mainTotal: 40,
  entries: {
    main: [90001, 90002, 90003, 90004].map(konamiId =>
      ({ konamiId, copies: 3, certainty: 'exact' as const })),
    extra: [], side: [],
  },
};

export const partialDeck: PartialDeck = {
  deckId: 'synthetic-partial', revision: '2', context, registration: 'partial', mainTotal: 40,
  entries: {
    main: [
      { konamiId: 90001, copies: 2, certainty: 'minimum' },
      { attributes: spellTrap, copies: 2, certainty: 'minimum' },
      { konamiId: 90002, copies: 1, certainty: 'exact' },
    ],
    extra: [{ konamiId: 90101, copies: 1, certainty: 'exact' }],
    side: [{ konamiId: 90201, copies: 1, certainty: 'exact' }],
  },
};

/** 線形合同法。テストで毎回同じ初手を引くために使う。 */
export function createSeededRandom(seed: number): RandomSource {
  let current = seed;
  return exclusiveMax => {
    current = (current * 1103515245 + 12345) % 2147483648;
    return current % exclusiveMax;
  };
}

export function start(deck: DeckVersion, request: OpeningRequest) {
  const result = startOpening(deck, request);
  if (!result.ok) throw new Error(result.diagnostic.reason);
  return result.value;
}

export function countKnown(cards: readonly CardInstance[], konamiId: number) {
  return cards.filter(card => card.identity.kind === 'known' && card.identity.konamiId === konamiId)
    .length;
}

export function expectRecordsDecode(opening: Opening, state: GameState) {
  const decodedOpening = decodeOpening(JSON.parse(JSON.stringify(opening)));
  expect(decodedOpening).toEqual({ ok: true, value: opening });
  expect(decodeGameState(JSON.parse(JSON.stringify(state)))).toEqual({ ok: true, value: state });
  if (decodedOpening.ok) expect(createInitialState(decodedOpening.value)).toEqual(state);
}

export function expectConserved(deck: DeckVersion, opening: Opening, state: GameState) {
  const all = [...opening.hand.map(entry => entry.card), ...opening.remaining.main];
  expect(all).toHaveLength(deck.mainTotal);
  expect(new Set(state.cards.map(card => card.instanceId)).size).toBe(state.cards.length);
  expect(state.players.self.remainingDeckCount).toBe(deck.mainTotal - 5);
  expect(state.cards.filter(card => card.location.zone === 'hand')).toHaveLength(5);
  expect(state.cards.filter(card => card.location.zone === 'deck'))
    .toHaveLength(deck.mainTotal - 5);
  expect(state).toMatchObject({ turn: 1, turnPlayer: 'self', phase: 'main1', chain: null });
}
