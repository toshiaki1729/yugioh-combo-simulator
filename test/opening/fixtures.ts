import type { DeckVersion, HandCardChoice, OpeningResult } from '../../src/core';
import { addCard, addKindSlot, convertDeckDraft, createDeckDraft, setFormat, type DeckDraft } from '../../src/deck';
import { createSpecifiedPicks, pickOpeningCard, togglePickedUse } from '../../src/opening';
import { createPartialDraft, getCard, link, mainCards, registerMain, ritual } from '../deck/fixtures';

export { getCard, mainCards };

const mainDeck = registerMain(setFormat(createDeckDraft('full'), 'OCG'), 40);
export const fullDraft = addCard(addCard(mainDeck, 'extra', link), 'side', ritual);
export const partialDraft = addKindSlot(registerMain(createPartialDraft(), 12), 'spellTrap', 3);

export function convert(draft: DeckDraft) {
  const result = convertDeckDraft(draft, getCard);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.value;
}

export function unwrap<T>(result: OpeningResult<T>): T {
  if (!result.ok) throw new Error(result.diagnostic.reason);
  return result.value;
}

export function named(index: number): HandCardChoice {
  return { kind: 'card', konamiId: mainCards[index].konamiId };
}

export function pickCards(deck: DeckVersion, choices: HandCardChoice[]) {
  return choices.reduce((picks, card) => unwrap(pickOpeningCard(deck, picks, card, getCard)),
    createSpecifiedPicks(deck));
}

export function pickScenarioHand(deck: DeckVersion) {
  const picks = pickCards(deck, [
    named(1), { kind: 'entry', entryIndex: 4 }, named(0), { kind: 'unregistered' }, named(1),
  ]);
  return unwrap(togglePickedUse(picks, 1));
}
