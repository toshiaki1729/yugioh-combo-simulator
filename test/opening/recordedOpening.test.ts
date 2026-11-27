import { expect, it, vi } from 'vitest';
import { createInitialState, startOpening } from '../../src/core';
import { convertDeckDraft, removeCard, setRegistration } from '../../src/deck';
import { makeRandomOpening, makeSpecifiedOpening, summarizeOpening, toggleOpeningUse } from '../../src/opening';
import { convert, fullDraft, getCard, mainCards, partialDraft, pickScenarioHand, unwrap } from './fixtures';

it('makes the ordered S8 opening on S7 and leaves 9 named, 2 kind-only and 24 other cards', () => {
  const deck = convert(partialDraft);
  const picks = pickScenarioHand(deck);
  const { opening, state } = unwrap(makeSpecifiedOpening(deck, picks, 'specified-S8'));
  expect(opening.id).toBe('specified-S8');
  expect(opening.hand.map(({ card }) => card.identity)).toEqual([
    { kind: 'known', konamiId: mainCards[1].konamiId },
    { kind: 'anonymous', attributes: { kinds: ['spell', 'trap'] } },
    { kind: 'known', konamiId: mainCards[0].konamiId },
    { kind: 'anonymous', attributes: {} },
    { kind: 'known', konamiId: mainCards[1].konamiId },
  ]);
  expect(state.reserved).toEqual([opening.hand[1].card.instanceId]);
  expect(summarizeOpening(opening, deck, getCard)).toEqual({
    hand: [
      { label: mainCards[1].name, use: 'available' }, { label: '魔法・罠（名前なし）', use: 'reserved' },
      { label: mainCards[0].name, use: 'available' }, { label: 'その他', use: 'available' },
      { label: mainCards[1].name, use: 'available' },
    ],
    remaining: { main: 35, named: 9, kindOnly: 2, other: 24, extra: 0, side: 0 },
    method: '指定', isFromEarlierVersion: false,
  });
});

it.each(['sampled', 'specified'] as const)('toggles all five positions of a %s record without redrawing', method => {
  const deck = convert(partialDraft);
  const random = vi.fn(() => 0);
  const made = method === 'sampled' ? makeRandomOpening(deck, 'made', random)
    : makeSpecifiedOpening(deck, pickScenarioHand(deck), 'made');
  const initial = unwrap(made).opening;
  const original = structuredClone(initial);
  expect(random).toHaveBeenCalledTimes(method === 'sampled' ? 5 : 0);
  random.mockImplementation(() => { throw new Error('Unexpected redraw'); });
  let previous = initial;
  for (let position = 0; position < 5; position++) {
    const snapshot = structuredClone(previous);
    const expected = structuredClone(previous);
    const entry = expected.hand[position];
    entry.use = entry.use === 'reserved' ? 'available' : 'reserved';
    const { opening, state } = unwrap(toggleOpeningUse(previous, position));
    expect(opening).not.toBe(previous);
    expect(opening).toEqual(expected);
    expect(previous).toEqual(snapshot);
    expect(state).toEqual(createInitialState(expected));
    expect(state.reserved).toEqual(expected.hand.filter(item => item.use === 'reserved')
      .map(item => item.card.instanceId));
    previous = opening;
  }
  expect(initial).toEqual(original);
  expect(toggleOpeningUse(previous, 5)).toMatchObject({
    ok: false, diagnostic: { code: 'missing-hand-position' },
  });
});

it('keeps the S10 summary after removal, supports marking on an invalid draft and compares both reference fields', () => {
  const deck = convert(partialDraft);
  const { opening } = unwrap(makeSpecifiedOpening(deck, pickScenarioHand(deck), 'before-edit'));
  const summary = summarizeOpening(opening, deck, getCard);
  const edited = removeCard(partialDraft, 'main', mainCards[1].konamiId);
  const invalid = setRegistration(edited, 'full');
  expect(convertDeckDraft(invalid, getCard).ok).toBe(false);
  const invalidRef = { deckId: invalid.deckId, revision: String(invalid.revision) };
  for (const current of [convert(edited), invalidRef, { ...deck, deckId: 'different' }]) {
    expect(summarizeOpening(opening, current, getCard)).toEqual({ ...summary, isFromEarlierVersion: true });
  }
  const marked = unwrap(toggleOpeningUse(opening, 0));
  expect(summarizeOpening(marked.opening, invalidRef, getCard)).toEqual({
    ...summary, isFromEarlierVersion: true, hand: [
      { label: mainCards[1].name, use: 'reserved' }, ...summary.hand.slice(1),
    ],
  });
  const fresh = unwrap(makeRandomOpening(convert(edited), 'after-edit', () => 0));
  expect(fresh.opening.deck.revision).toBe(String(edited.revision));
  expect(fresh.opening.registeredDeck.entries.main).not.toContainEqual(expect.objectContaining({
    konamiId: mainCards[1].konamiId,
  }));
});

it('draws once per caller ID, summarizes a missing name by CID, and forwards random-source diagnostics', () => {
  const deck = convert(fullDraft);
  const random = vi.fn((_exclusiveMax: number) => 0);
  const first = unwrap(makeRandomOpening(deck, 'first', random));
  const second = unwrap(makeRandomOpening(deck, 'second', random));
  expect(random.mock.calls.flat()).toEqual([40, 39, 38, 37, 36, 40, 39, 38, 37, 36]);
  expect(first.opening.id).toBe('first');
  expect(second.opening).toEqual({ ...first.opening, id: 'second' });
  const summary = summarizeOpening(first.opening, deck, () => undefined);
  expect(summary).toEqual({
    hand: [0, 0, 0, 1, 1].map(index => ({
      label: `カード（CID ${mainCards[index].konamiId}）`, use: 'available',
    })),
    remaining: { main: 35, named: 35, kindOnly: 0, other: 0, extra: 1, side: 1 },
    method: 'ランダム', isFromEarlierVersion: false,
  });
  const invalid = () => -1;
  expect(makeRandomOpening(deck, 'invalid', invalid)).toEqual(startOpening(deck, {
    method: 'sampled', id: 'invalid', random: invalid,
  }));
});
