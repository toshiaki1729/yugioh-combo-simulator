import { createCardDb, type CardData } from '../../src/carddb';
import { addCard, createDeckDraft, setCardCount, setRegistration, type DeckDraft, type DeckSection } from '../../src/deck';

export const mainCards: CardData[] = Array.from({ length: 21 }, (_, index) => ({
  konamiId: 100 + index, name: `試験カード（${index + 1}）`, kinds: ['monster'],
  monsterTypes: ['effect'], hasCompleteMonsterTypes: false,
}));
export const link: CardData = { konamiId: 13036, name: 'デコード・トーカー', kinds: ['monster'],
  monsterTypes: ['link', 'effect'], hasCompleteMonsterTypes: false };
export const ritual: CardData = { konamiId: 4370, name: 'カオス・ソルジャー', kinds: ['monster'],
  monsterTypes: ['ritual'], hasCompleteMonsterTypes: false };
export const sameName: CardData = { konamiId: 19092, name: ritual.name, kinds: ['monster'] };
export const { getCard } = createCardDb({
  version: 1, generatedAt: '2026-11-27T00:00:00Z', cards: [...mainCards, link, ritual, sameName],
});

export function createPartialDraft() {
  return setRegistration(createDeckDraft('test-deck'), 'partial');
}

export function register(draft: DeckDraft, section: DeckSection, card: CardData, copies: number) {
  return setCardCount(addCard(draft, section, card), section, card.konamiId, copies);
}

export function registerMain(draft: DeckDraft, copies: number) {
  for (let index = 0; index * 3 < copies; index++) {
    draft = register(draft, 'main', mainCards[index], Math.min(3, copies - index * 3));
  }
  return draft;
}
