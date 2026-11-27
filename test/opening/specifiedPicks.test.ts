import { expect, it } from 'vitest';
import { startOpening } from '../../src/core';
import { addKindSlot, removeCard } from '../../src/deck';
import {
  createSpecifiedPicks, listOpeningCandidates, makeSpecifiedOpening, pickOpeningCard,
  togglePickedUse, unpickOpeningCard,
} from '../../src/opening';
import { createPartialDraft, link, ritual } from '../deck/fixtures';
import { convert, fullDraft, getCard, mainCards, named, partialDraft, pickCards, unwrap } from './fixtures';

it('lists only full-deck main entries, keeps exhausted copies visible and restores an unpicked copy', () => {
  const deck = convert(fullDraft);
  const picks = pickCards(deck, [named(13), named(0), named(0)]);
  const candidates = unwrap(listOpeningCandidates(deck, picks, getCard));
  const available = [1, ...Array(12).fill(3), 0];
  expect(candidates).toEqual(mainCards.slice(0, 14).map((card, index) => ({
    card: named(index), label: card.name, available: available[index],
  })));
  expect(pickOpeningCard(deck, picks, named(13), getCard)).toMatchObject({
    ok: false, diagnostic: { code: 'no-copies-left' },
  });
  for (const card of [
    { kind: 'card', konamiId: link.konamiId } as const,
    { kind: 'card', konamiId: ritual.konamiId } as const,
    { kind: 'entry', entryIndex: 0 } as const,
  ]) {
    expect(pickOpeningCard(deck, picks, card, getCard)).toMatchObject({
      ok: false, diagnostic: { code: 'not-main-candidate' },
    });
  }
  const marked = unwrap(togglePickedUse(picks, 1));
  const removed = unwrap(unpickOpeningCard(marked, 0));
  expect(removed.hand).toEqual([
    { card: named(0), use: 'reserved' }, { card: named(0), use: 'available' },
  ]);
  expect(picks.hand.map(entry => entry.use)).toEqual(['available', 'available', 'available']);
  expect(unwrap(listOpeningCandidates(deck, removed, getCard))[13].available).toBe(1);
  const five = pickCards(deck, [named(0), named(0), named(0), named(1), named(1)]);
  expect(makeSpecifiedOpening(deck, five, 'full-hand').ok).toBe(true);
  expect(pickOpeningCard(deck, five, named(1), getCard)).toMatchObject({
    ok: false, diagnostic: { code: 'hand-already-full' },
  });
});

it('counts each same-kind slot separately and refuses stale picks after a preceding main entry is removed', () => {
  const draft = addKindSlot(partialDraft, 'spellTrap', 1);
  const deck = convert(draft);
  const slot = { kind: 'entry', entryIndex: 5 } as const;
  const picks = pickCards(deck, [slot, named(1), { kind: 'unregistered' }]);
  expect(unwrap(listOpeningCandidates(deck, picks, getCard)).slice(4)).toEqual([
    { card: { kind: 'entry', entryIndex: 4 }, label: '魔法・罠（名前なし）', available: 3 },
    { card: slot, label: '魔法・罠（名前なし）', available: 0 },
    { card: { kind: 'unregistered' }, label: 'その他', available: 23 },
  ]);
  expect(pickOpeningCard(deck, picks, slot, getCard)).toMatchObject({
    ok: false, diagnostic: { code: 'no-copies-left' },
  });
  const withBothSlots = unwrap(pickOpeningCard(deck, picks, { kind: 'entry', entryIndex: 4 }, getCard));
  const five = unwrap(pickOpeningCard(deck, withBothSlots, named(0), getCard, 'reserved'));
  const { opening } = unwrap(makeSpecifiedOpening(deck, five, 'both-slots'));
  expect(opening.hand[0].card.instanceId).toBe('instance:main-entry-6-1');
  expect(opening.hand[3].card.instanceId).toBe('instance:main-entry-5-1');
  expect(opening.hand[4].use).toBe('reserved');
  const edited = convert(removeCard(draft, 'main', mainCards[0].konamiId));
  for (const changed of [edited, { ...deck, deckId: 'another' }]) {
    for (const result of [
      listOpeningCandidates(changed, picks, getCard), pickOpeningCard(changed, picks, named(1), getCard),
      makeSpecifiedOpening(changed, picks, 'stale'),
    ]) expect(result).toMatchObject({ ok: false, diagnostic: { code: 'different-deck-version' } });
  }
  const fresh = unwrap(listOpeningCandidates(edited, createSpecifiedPicks(edited), getCard));
  expect(fresh.slice(3, 5).map(candidate => candidate.card)).toEqual([
    { kind: 'entry', entryIndex: 3 }, { kind: 'entry', entryIndex: 4 },
  ]);
});

it('keeps exhausted その他 visible and omits it when there were no unregistered cards', () => {
  const other = { kind: 'unregistered' } as const;
  const deck = convert(addKindSlot(partialDraft, 'spell', 24));
  const picks = pickCards(deck, [other]);
  expect(unwrap(listOpeningCandidates(deck, picks, getCard)).at(-1)).toEqual({
    card: other, label: 'その他', available: 0,
  });
  expect(pickOpeningCard(deck, picks, other, getCard)).toMatchObject({
    ok: false, diagnostic: { code: 'no-copies-left' },
  });
  const registered = convert(addKindSlot(partialDraft, 'spell', 25));
  expect(unwrap(listOpeningCandidates(registered, createSpecifiedPicks(registered), getCard))
    .some(candidate => candidate.card.kind === 'unregistered')).toBe(false);
});

it('labels the four kind-only choices and passes their indexed identities to the core', () => {
  let draft = createPartialDraft();
  for (const kind of ['monster', 'spell', 'trap', 'spellTrap'] as const) draft = addKindSlot(draft, kind);
  const deck = convert(draft);
  const candidates = unwrap(listOpeningCandidates(deck, createSpecifiedPicks(deck), getCard));
  expect(candidates.map(candidate => candidate.label)).toEqual([
    'モンスター（名前なし）', '魔法（名前なし）', '罠（名前なし）', '魔法・罠（名前なし）', 'その他',
  ]);
  const picks = pickCards(deck, candidates.map(candidate => candidate.card));
  const { opening } = unwrap(makeSpecifiedOpening(deck, picks, 'four-kinds'));
  expect(opening.hand.map(({ card }) => card.identity)).toEqual(
    [{ kinds: ['monster'] }, { kinds: ['spell'] }, { kinds: ['trap'] }, { kinds: ['spell', 'trap'] }, {}]
      .map(attributes => ({ kind: 'anonymous', attributes })),
  );
});

it('returns the core diagnostic for an incomplete hand and refuses edits outside the selected positions', () => {
  const deck = convert(partialDraft);
  const picks = pickCards(deck, [named(0)]);
  expect(makeSpecifiedOpening(deck, picks, 'incomplete')).toEqual(
    startOpening(deck, { method: 'specified', hand: picks.hand, id: 'incomplete' }),
  );
  for (const position of [-1, 0.5, 1]) {
    for (const result of [unpickOpeningCard(picks, position), togglePickedUse(picks, position)]) {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'missing-hand-position' } });
    }
  }
});
