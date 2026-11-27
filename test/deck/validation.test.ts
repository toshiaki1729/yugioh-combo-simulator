import { expect, it } from 'vitest';
import {
  addCard, addKindSlot, convertDeckDraft, createDeckDraft, getDeckTotals, setCardCount, setFormat,
  setKindSlot, setPartialMainSize, setRegistration, validateDeckDraft, type DeckDraft,
} from '../../src/deck';
import { createPartialDraft, getCard, link, mainCards, register, registerMain, ritual, sameName } from './fixtures';

function rejected(draft: DeckDraft) {
  const problems = validateDeckDraft(draft, getCard);
  expect(problems.length).toBeGreaterThan(0);
  expect(convertDeckDraft(draft, getCard)).toEqual({ ok: false, problems });
  return problems;
}

it('rejects two main plus two side copies of one CID', () => {
  const main = register(setFormat(createPartialDraft(), 'OCG'), 'main', ritual, 2);
  expect(rejected(register(main, 'side', ritual, 2))).toMatchObject([
    { code: 'same-name-limit', section: 'main', konamiId: ritual.konamiId },
  ]);
});

it('rejects 2 + 2 and accepts 2 + 1 of the same Japanese name on CIDs 4370 and 19092', () => {
  const main = register(createPartialDraft(), 'main', ritual, 2);
  const both = register(main, 'main', sameName, 2);
  expect(rejected(both).map(problem => problem.code)).toEqual(['same-name-limit']);
  const legal = setCardCount(both, 'main', 19092, 1);
  expect(validateDeckDraft(legal, getCard)).toEqual([]);
  expect(convertDeckDraft(legal, getCard)).toMatchObject({ ok: true, value: { entries: { main: [
    { konamiId: 4370, copies: 2 }, { konamiId: 19092, copies: 1 },
  ] } } });
});

it('includes the Extra Deck in the same-name limit', () => {
  const main = register(setFormat(createPartialDraft(), 'OCG'), 'extra', link, 2);
  expect(rejected(register(main, 'side', link, 2))).toMatchObject([{ code: 'same-name-limit', section: 'extra' }]);
});

it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('locates invalid count %s on named entries and slots', copies => {
  const main = register(createPartialDraft(), 'main', ritual, copies);
  const slot = setKindSlot(addKindSlot(main, 'trap'), 0, 'trap', copies);
  expect(rejected(slot)).toMatchObject([
    { code: 'invalid-count', section: 'main', konamiId: 4370 },
    { code: 'invalid-count', section: 'main', slotIndex: 0 },
  ]);
  expect(setCardCount(slot, 'main', 4370, copies)).toBe(slot);
  expect(setKindSlot(slot, 0, 'trap', copies)).toBe(slot);
});

it('rejects a kind-only count of 1.5 on addition', () => {
  expect(rejected(addKindSlot(createPartialDraft(), 'spellTrap', 1.5))).toMatchObject([
    { code: 'invalid-count', section: 'main', slotIndex: 0 },
  ]);
});

it('reports invalid-count and same-name-limit for 3 main plus 1.5 side across two CIDs', () => {
  const main = register(setFormat(createPartialDraft(), 'OCG'), 'main', ritual, 3);
  const draft = register(main, 'side', sameName, 1.5);
  expect(getDeckTotals(draft)).toMatchObject({ main: 3, side: 0 });
  expect(rejected(draft)).toMatchObject([
    { code: 'invalid-count', section: 'side', konamiId: 19092 },
    { code: 'same-name-limit', section: 'main', konamiId: 4370 },
  ]);
  const fewer = setCardCount(draft, 'main', 4370, 2);
  expect(rejected(fewer).map(problem => problem.code)).toEqual(['invalid-count']);
});

it('reports invalid-count and registered-over-size for 40 kind-only plus 1.5 named', () => {
  const draft = register(addKindSlot(createPartialDraft(), 'trap', 40), 'main', ritual, 1.5);
  expect(getDeckTotals(draft)).toMatchObject({ main: 40, unregistered: 0 });
  expect(rejected(draft)).toMatchObject([
    { code: 'invalid-count', section: 'main', konamiId: 4370 },
    { code: 'registered-over-size', section: 'main' },
  ]);
});

it('includes a fractional slot in the partial main limit and a fractional row in the full main limit', () => {
  const partial = addKindSlot(registerMain(createPartialDraft(), 40), 'spell', 0.5);
  const full = register(registerMain(createDeckDraft('full'), 60), 'main', ritual, 0.5);
  expect(getDeckTotals(partial).main).toBe(40);
  expect(getDeckTotals(full).main).toBe(60);
  expect(rejected(partial).map(problem => problem.code)).toEqual(['invalid-count', 'registered-over-size']);
  expect(rejected(full).map(problem => problem.code)).toEqual(['invalid-count', 'full-main-size']);
});

it('retains the side deck when MD makes it invalid and restores it on return to OCG', () => {
  const paper = register(setFormat(createPartialDraft(), 'OCG'), 'side', link, 3);
  const digital = setFormat(paper, 'MD');
  expect(rejected(digital)).toMatchObject([{ code: 'md-side-deck', section: 'side' }]);
  const restored = setFormat(digital, 'OCG');
  expect(restored.entries.side).toEqual(paper.entries.side);
  expect(convertDeckDraft(restored, getCard).ok).toBe(true);
});

it.each([39, 61])('rejects full registration with %i main cards', copies => {
  const draft = registerMain(createDeckDraft('full'), copies);
  expect(rejected(draft)).toMatchObject([{ code: 'full-main-size', section: 'main' }]);
});

it.each([0, 39, 61, 40.5, NaN, Infinity])('rejects partial main size %s', size => {
  expect(rejected(setPartialMainSize(createPartialDraft(), size))).toMatchObject([
    { code: 'partial-main-size', section: 'main' },
  ]);
});

it('counts named and kind-only cards together and clamps the unregistered remainder at zero', () => {
  const draft = addKindSlot(registerMain(createPartialDraft(), 12), 'spellTrap', 29);
  expect(rejected(draft)).toMatchObject([{ code: 'registered-over-size', section: 'main' }]);
  expect(getDeckTotals(draft)).toEqual({ main: 41, unregistered: 0, extra: 0, side: 0 });
  const exact = setKindSlot(draft, 0, 'spellTrap', 28);
  expect(validateDeckDraft(exact, getCard)).toEqual([]);
  expect(getDeckTotals(exact).unregistered).toBe(0);
});

it.each(['extra', 'side'] as const)('allows 15 and rejects 16 in %s independently of copy limits', section => {
  const cards = mainCards.slice(0, 6).map(card => ({ ...link, konamiId: card.konamiId, name: card.name }));
  const lookup = (konamiId: number) => cards.find(card => card.konamiId === konamiId);
  let draft = setFormat(createPartialDraft(), 'OCG');
  for (const card of cards.slice(0, 5)) draft = register(draft, section, card, 3);
  expect(convertDeckDraft(draft, lookup).ok).toBe(true);
  draft = addCard(draft, section, cards[5]);
  expect(convertDeckDraft(draft, lookup)).toMatchObject({ ok: false, problems: [{ code: 'section-size-limit', section }] });
  draft = setCardCount(draft, section, cards[5].konamiId, 1.5);
  expect(getDeckTotals(draft)[section]).toBe(15);
  expect(convertDeckDraft(draft, lookup)).toMatchObject({ ok: false, problems: [
    { code: 'invalid-count', section }, { code: 'section-size-limit', section },
  ] });
});

it('reports the retained kind-only slot in a full registration', () => {
  const draft = addKindSlot(registerMain(createPartialDraft(), 40), 'spell', 1);
  const full = setRegistration(draft, 'full');
  expect(rejected(full)).toMatchObject([{ code: 'slot-in-full-deck', section: 'main', slotIndex: 0 }]);
  expect(full.kindSlots).toEqual(draft.kindSlots);
});

it('reports an Extra-only monster in main and an unknown CID together; correcting one preserves the other', () => {
  const missing = { ...ritual, konamiId: 99999 };
  const draft = addCard(addCard(createPartialDraft(), 'main', link), 'main', missing);
  expect(rejected(draft)).toMatchObject([
    { code: 'wrong-section', section: 'main', konamiId: link.konamiId },
    { code: 'unknown-card', section: 'main', konamiId: missing.konamiId },
  ]);
  const corrected = setCardCount(draft, 'main', link.konamiId, 0);
  expect(corrected.entries.main).toEqual([draft.entries.main[1]]);
  expect(rejected(corrected)).toMatchObject([{ code: 'unknown-card', konamiId: missing.konamiId }]);
});

it('rejects duplicate CID rows supplied in one section of a plain draft', () => {
  const draft = addCard(createPartialDraft(), 'main', ritual);
  const entries = { ...draft.entries, main: [...draft.entries.main, ...draft.entries.main] };
  expect(rejected({ ...draft, entries })).toMatchObject([{ code: 'duplicate-entry', section: 'main', konamiId: 4370 }]);
});
