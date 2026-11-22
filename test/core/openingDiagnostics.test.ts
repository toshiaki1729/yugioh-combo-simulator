import { expect, it } from 'vitest';
import { startOpening } from '../../src/core';
import type { DeckVersion, HandCardChoice, OpeningRequest } from '../../src/core';
import { createSeededRandom, fullDeck, partialDeck } from './helpers/openingDecks';

const filler: HandCardChoice = { kind: 'card', konamiId: 90003 };

function specify(...choices: HandCardChoice[]): OpeningRequest {
  const cards = [...choices, ...Array<HandCardChoice>(5).fill(filler)].slice(0, 5);
  return { method: 'specified', id: 'bad', hand: cards.map(card => ({ card, use: 'available' })) };
}

function expectFailure(deck: DeckVersion, request: OpeningRequest, expected: {
  code: string; path: readonly (string | number)[]; reason: string; detail?: string;
}) {
  expect(startOpening(deck, request)).toEqual({ ok: false, diagnostic: expected });
}

it('rejects naming more copies than the deck has', () => {
  const two = { kind: 'card', konamiId: 90002 } as const;
  expectFailure(fullDeck, specify(two, two, two), {
    code: 'card-copies-exceeded', path: ['hand', 2, 'card'], detail: '90002',
    reason: '初手の 3 枚目までに指定したカード（CID 90002）の枚数が、デッキの登録枚数（2 枚）を超えています。',
  });
});

it('rejects a side-deck card even when it is not in the main deck', () => {
  expectFailure(fullDeck, specify({ kind: 'card', konamiId: 90201 }), {
    code: 'card-in-side-deck', path: ['hand', 0, 'card', 'konamiId'], detail: '90201',
    reason: '初手の 1 枚目に指定したカード（CID 90201）はサイドデッキのカードです。'
      + '初手にはメインデッキのカードを指定してください。',
  });
});

it('rejects an Extra Deck card and an unregistered CID', () => {
  expectFailure(fullDeck, specify(filler, { kind: 'card', konamiId: 90101 }), {
    code: 'card-in-extra-deck', path: ['hand', 1, 'card', 'konamiId'], detail: '90101',
    reason: '初手の 2 枚目に指定したカード（CID 90101）はエクストラデッキのカードです。'
      + '初手にはメインデッキのカードを指定してください。',
  });
  expectFailure(fullDeck, specify({ kind: 'card', konamiId: 99999 }), {
    code: 'card-not-registered', path: ['hand', 0, 'card', 'konamiId'], detail: '99999',
    reason: '初手の 1 枚目に指定したカード（CID 99999）はデッキに登録されていません。',
  });
});

it('rejects anonymous slots and unregistered cards beyond their counts', () => {
  const slot = { kind: 'entry', entryIndex: 1 } as const;
  expectFailure(partialDeck, specify(slot, slot, slot), {
    code: 'entry-copies-exceeded', path: ['hand', 2, 'card'], detail: '1',
    reason: '初手の 3 枚目までに指定した登録枠（メインデッキの 2 番目）の枚数が、登録枚数（2 枚）を超えています。',
  });
  expectFailure(partialDeck, specify({ kind: 'entry', entryIndex: 7 }), {
    code: 'entry-not-found', path: ['hand', 0, 'card', 'entryIndex'], detail: '7',
    reason: '初手の 1 枚目に指定した登録枠（メインデッキの 8 番目）はありません。',
  });
  expectFailure(fullDeck, specify({ kind: 'unregistered' }), {
    code: 'unregistered-copies-exceeded', path: ['hand', 0, 'card'],
    reason: '初手の 1 枚目までに指定した未登録のカードの枚数が、メインデッキの未登録の枚数（0 枚）を超えています。',
  });
});

it('rejects a specified hand that is not five cards', () => {
  const request: OpeningRequest = { method: 'specified', id: 'short',
    hand: [{ card: filler, use: 'available' }] };
  expectFailure(fullDeck, request, {
    code: 'hand-size-mismatch', path: ['hand'], detail: '1',
    reason: '初手には 5 枚のカードを指定してください（指定は 1 枚です）。',
  });
});

it('rejects a deck that cannot provide an opening hand', () => {
  const small: DeckVersion = { ...partialDeck, mainTotal: 4, entries: {
    main: [{ konamiId: 90001, copies: 2, certainty: 'exact' }], extra: [], side: [],
  } };
  expectFailure(small, specify(), {
    code: 'deck-too-small', path: ['mainTotal'],
    reason: 'メインデッキが 4 枚のため、初手の 5 枚を引けません。',
  });
  expectFailure({ ...fullDeck, mainTotal: 41 }, specify(), {
    code: 'main-total-mismatch', path: ['mainTotal'],
    reason: 'メインデッキに登録した枚数の合計（40 枚）が、メインデッキの枚数（41 枚）と合いません。',
  });
  expectFailure({ ...partialDeck, mainTotal: 4 }, specify(), {
    code: 'main-total-mismatch', path: ['mainTotal'],
    reason: 'メインデッキに登録した枚数の合計（5 枚）が、メインデッキの枚数（4 枚）と合いません。',
  });
});

it('rejects random values outside the range and reserved positions outside the hand', () => {
  expectFailure(fullDeck, { method: 'sampled', id: 'x', random: exclusiveMax => exclusiveMax }, {
    code: 'invalid-random-value', path: ['random'], detail: '40',
    reason: '乱数の値「40」が 0 以上 40 未満の整数ではありません。',
  });
  const random = createSeededRandom(1);
  expectFailure(fullDeck, { method: 'sampled', id: 'x', random, reservedHandIndexes: [0, 5] }, {
    code: 'reserved-index-out-of-range', path: ['reservedHandIndexes', 1], detail: '5',
    reason: '使用しない手札に指定した 6 枚目は、初手の 5 枚の中にありません。',
  });
});
