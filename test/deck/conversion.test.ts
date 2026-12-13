import { expect, it } from 'vitest';
import { decodeDeckVersion, type DeckVersion } from '../../src/core';
import {
  addCard, addKindSlot, convertDeckDraft, createDeckDraft, getDeckRulesContext, getDeckTotals, setCardCount,
  setFormat, setPartialMainSize, type DeckDraft,
} from '../../src/deck';
import { start } from '../core/helpers/openingDecks';
import { createPartialDraft, getCard, link, mainCards, register, registerMain, ritual } from './fixtures';

function convert(draft: DeckDraft): DeckVersion {
  const result = convertDeckDraft(draft, getCard);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  expect(decodeDeckVersion(result.value)).toEqual({ ok: true, value: result.value });
  return result.value;
}

function specifyFive(deck: DeckVersion) {
  const hand = [0, 1, 2, 3, 0].map(index => ({
    card: { kind: 'card' as const, konamiId: mainCards[index].konamiId }, use: 'available' as const,
  }));
  return start(deck, { id: 'specified', method: 'specified', hand }).opening;
}

it.each([40, 60])('converts and opens a legal %i-card full deck in registration order', size => {
  let draft = registerMain(setFormat(createDeckDraft('full'), 'OCG'), size);
  draft = register(draft, 'extra', link, 2);
  draft = register(draft, 'side', ritual, 1);
  expect(getDeckTotals(draft)).toEqual({ main: size, unregistered: 0, extra: 2, side: 1 });
  const deck = convert(draft);
  const entries = mainCards.slice(0, Math.ceil(size / 3)).map(({ konamiId }, index) => ({
    konamiId, copies: Math.min(3, size - 3 * index),
  }));
  expect(deck).toEqual({ deckId: 'full', revision: String(draft.revision), registration: 'full',
    context: getDeckRulesContext('OCG'), mainTotal: size, entries: {
      main: entries, extra: [{ konamiId: link.konamiId, copies: 2 }], side: [{ konamiId: ritual.konamiId, copies: 1 }],
    } });
  const opening = specifyFive(deck);
  expect(opening.hand).toHaveLength(5);
  expect(opening.remaining.main).toHaveLength(size - 5);
  expect(opening.remaining.extra).toHaveLength(2);
  expect(opening.remaining.side).toHaveLength(1);
  const edited = setCardCount(draft, 'main', mainCards[0].konamiId, 0);
  expect(edited.revision).toBe(draft.revision + 1);
  expect(opening.deck).toEqual({ deckId: draft.deckId, revision: String(draft.revision) });
  expect(opening.registeredDeck.entries.main).toEqual(entries);
});

it('opens S7 with 15 registered of 40; five named picks leave 7 named, 3 kind-only and 25 other', () => {
  const draft = addKindSlot(registerMain(createPartialDraft(), 12), 'spellTrap', 3);
  expect(getDeckTotals(draft)).toEqual({ main: 15, unregistered: 25, extra: 0, side: 0 });
  const deck = convert(draft);
  expect(deck).toEqual({ deckId: draft.deckId, revision: String(draft.revision), context: getDeckRulesContext('MD'),
    registration: 'partial', mainTotal: 40, entries: { main: [
      ...mainCards.slice(0, 4).map(({ konamiId }) => ({ konamiId, copies: 3, certainty: 'exact' })),
      { attributes: { kinds: ['spell', 'trap'] }, copies: 3, certainty: 'exact' },
    ], extra: [], side: [] } });
  const { remaining } = specifyFive(deck);
  expect(remaining.main).toHaveLength(35);
  const identities = remaining.main.map(card => card.identity);
  expect(identities.filter(identity => identity.kind === 'known')).toHaveLength(7);
  const anonymous = identities.flatMap(identity => identity.kind === 'anonymous' ? [identity.attributes] : []);
  expect(anonymous).toEqual([...Array(3).fill({ kinds: ['spell', 'trap'] }), ...Array(25).fill({})]);
});

it('places all four kinds after named main entries and uses exact counts in every partial section', () => {
  let draft = setPartialMainSize(setFormat(createPartialDraft(), 'OCG'), 55);
  for (const kind of ['trap', 'monster', 'spellTrap', 'spell'] as const) draft = addKindSlot(draft, kind, 2);
  draft = addCard(draft, 'main', mainCards[0]);
  draft = addCard(draft, 'extra', link);
  draft = addCard(draft, 'side', ritual);
  const deck = convert(draft);
  expect(deck.mainTotal).toBe(55);
  expect(deck.entries).toEqual({
    main: [{ konamiId: mainCards[0].konamiId, copies: 1, certainty: 'exact' },
      ...[['trap'], ['monster'], ['spell', 'trap'], ['spell']].map(kinds => ({
        attributes: { kinds }, copies: 2, certainty: 'exact',
      }))],
    extra: [{ konamiId: link.konamiId, copies: 1, certainty: 'exact' }],
    side: [{ konamiId: ritual.konamiId, copies: 1, certainty: 'exact' }],
  });
  const hand = [4, 2, 3, 0, 1].map(entryIndex => ({
    card: { kind: 'entry' as const, entryIndex }, use: 'available' as const,
  }));
  const { opening } = start(deck, { id: 'by-entry', method: 'specified', hand });
  expect(opening.hand.map(({ card }) => card.identity)).toEqual([
    { kind: 'anonymous', attributes: { kinds: ['spell'] } },
    { kind: 'anonymous', attributes: { kinds: ['monster'] } },
    { kind: 'anonymous', attributes: { kinds: ['spell', 'trap'] } },
    { kind: 'known', konamiId: mainCards[0].konamiId },
    { kind: 'anonymous', attributes: { kinds: ['trap'] } },
  ]);
  expect(opening.remaining.main).toHaveLength(50);
});
