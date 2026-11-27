import { expect, it } from 'vitest';
import {
  addCard, addKindSlot, createDeckDraft, removeCard, removeKindSlot, setCardCount, setFormat,
  setKindSlot, setPartialMainSize, setRegistration, type DeckDraft,
} from '../../src/deck';
import { mainCards } from './fixtures';

const [first, second] = mainCards;
const initial = createDeckDraft('page-id');

function edit(draft: DeckDraft, operation: (previous: DeckDraft) => DeckDraft) {
  const snapshot = structuredClone(draft);
  const next = operation(draft);
  expect(draft).toEqual(snapshot);
  expect(next).not.toBe(draft);
  expect(next.revision).toBe(draft.revision + 1);
  expect(next.deckId).toBe(draft.deckId);
  return next;
}

it('starts revision 1 with an empty full MD deck and partial size 40', () => {
  expect(initial).toEqual({ deckId: 'page-id', revision: 1, format: 'MD', registration: 'full',
    partialMainSize: 40, entries: { main: [], extra: [], side: [] }, kindSlots: [] });
});

it('adds, counts and removes named entries in first-addition order and only in their section', () => {
  let draft = edit(initial, previous => addCard(previous, 'main', first));
  draft = edit(draft, previous => addCard(previous, 'main', second));
  draft = edit(draft, previous => addCard(previous, 'side', first));
  draft = edit(draft, previous => addCard(previous, 'main', first));
  expect(draft.entries.main).toEqual([{ konamiId: first.konamiId, copies: 2 }, { konamiId: second.konamiId, copies: 1 }]);
  draft = edit(draft, previous => setCardCount(previous, 'main', first.konamiId, 3));
  expect(draft.entries.main[0].copies).toBe(3);
  draft = edit(draft, previous => setCardCount(previous, 'main', first.konamiId, 0));
  draft = edit(draft, previous => removeCard(previous, 'main', second.konamiId));
  expect(draft.entries).toEqual({ main: [], extra: [], side: [{ konamiId: first.konamiId, copies: 1 }] });
});

it('edits ordered slots individually and preserves them across registration and format changes', () => {
  let draft = edit(initial, previous => setFormat(previous, 'OCG'));
  draft = edit(draft, previous => setRegistration(previous, 'partial'));
  draft = edit(draft, previous => setPartialMainSize(previous, 55));
  draft = edit(draft, previous => addKindSlot(previous, 'spell'));
  draft = edit(draft, previous => addKindSlot(previous, 'spell', 2));
  draft = edit(draft, previous => setRegistration(previous, 'full'));
  draft = edit(draft, previous => setKindSlot(previous, 1, 'spellTrap', 3));
  expect(draft).toMatchObject({ partialMainSize: 55, format: 'OCG', registration: 'full',
    kindSlots: [{ kind: 'spell', copies: 1 }, { kind: 'spellTrap', copies: 3 }] });
  draft = edit(draft, previous => setKindSlot(previous, 0, 'spell', 0));
  expect(draft.kindSlots).toEqual([{ kind: 'spellTrap', copies: 3 }]);
  draft = edit(draft, previous => removeKindSlot(previous, 0));
  expect(draft.kindSlots).toEqual([]);
});

it('keeps the revision for unchanged values, empty additions and absent entries', () => {
  const draft = addKindSlot(addCard(initial, 'main', first), 'monster');
  for (const next of [
    setFormat(draft, 'MD'), setRegistration(draft, 'full'), setPartialMainSize(draft, 40),
    setCardCount(draft, 'main', first.konamiId, 1), setCardCount(draft, 'side', first.konamiId, 2),
    removeCard(draft, 'main', second.konamiId), setKindSlot(draft, 0, 'monster', 1),
    addKindSlot(draft, 'trap', 0), setKindSlot(draft, 1, 'monster', 1), removeKindSlot(draft, 1),
  ]) expect(next).toBe(draft);
  const invalid = setPartialMainSize(draft, NaN);
  expect(setPartialMainSize(invalid, NaN)).toBe(invalid);
});
