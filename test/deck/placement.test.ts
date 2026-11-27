import { expect, it } from 'vitest';
import type { CardData } from '../../src/carddb';
import { addCard, convertDeckDraft, getAllowedSections, setFormat, validateDeckDraft } from '../../src/deck';
import { createPartialDraft, link, mainCards, ritual, sameName } from './fixtures';

const cases: { label: string; card: CardData; primary: 'main' | 'extra' }[] = [
  { label: 'Link', card: link, primary: 'extra' },
  { label: 'Pendulum Fusion', card: { ...link, monsterTypes: ['fusion', 'pendulum', 'effect'] }, primary: 'extra' },
  { label: 'Synchro', card: { ...link, monsterTypes: ['synchro'] }, primary: 'extra' },
  { label: 'Xyz', card: { ...link, monsterTypes: ['xyz'] }, primary: 'extra' },
  { label: 'Ritual', card: ritual, primary: 'main' },
  { label: 'Effect', card: mainCards[0], primary: 'main' },
  { label: 'unconfirmed monster type', card: sameName, primary: 'main' },
  { label: 'Spell', card: { konamiId: 30, name: '試験魔法', kinds: ['spell'] }, primary: 'main' },
  { label: 'Trap', card: { konamiId: 31, name: '試験罠', kinds: ['trap'] }, primary: 'main' },
];

it.each(cases)('offers and validates every section in MD and OCG for $label', ({ card, primary }) => {
  for (const format of ['MD', 'OCG'] as const) {
    const allowed = format === 'OCG' ? [primary, 'side'] : [primary];
    expect(getAllowedSections(card, format)).toEqual(allowed);
    for (const section of ['main', 'extra', 'side'] as const) {
      const draft = addCard(setFormat(createPartialDraft(), format), section, card);
      const lookup = (konamiId: number) => konamiId === card.konamiId ? card : undefined;
      const problems = validateDeckDraft(draft, lookup);
      const result = convertDeckDraft(draft, lookup);
      if (allowed.includes(section)) {
        expect(problems).toEqual([]);
        expect(result).toMatchObject({ ok: true });
      } else {
        let code = 'wrong-section';
        if (section === 'side') code = 'md-side-deck';
        else if (card.kinds[0] === 'monster' && !card.monsterTypes) code = 'unknown-monster-type';
        expect(problems).toHaveLength(1);
        expect(problems[0]).toMatchObject({ code, section });
        if (section !== 'side') expect(problems[0].konamiId).toBe(card.konamiId);
        expect(result).toEqual({ ok: false, problems });
      }
    }
  }
});
