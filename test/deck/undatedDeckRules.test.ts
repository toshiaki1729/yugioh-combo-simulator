import { expect, it, vi } from 'vitest';
import { addCard, convertDeckDraft, createDeckDraft, deckMessages, setFormat,
  setRegistration, validateDeckDraft } from '../../src/deck';
import type { CardData } from '../../src/carddb';

vi.mock('../../data/deckRules.json', async original => {
  const { default: rules } = await original<{ default: typeof import('../../data/deckRules.json') }>();
  return { default: { ...rules, listEvidence: { ...rules.listEvidence, effectiveDate: null } } };
});

it('uses the ordinary copy cap and shows unverified compliance when the bundled OCG list is undated', () => {
  const card: CardData = { konamiId: 9455, name: '増殖するＧ', kinds: ['monster'],
    monsterTypes: ['effect'] };
  const getCard = (id: number) => id === card.konamiId ? card : undefined;
  let draft = setRegistration(setFormat(createDeckDraft('undated'), 'OCG'), 'partial');
  draft = addCard(addCard(draft, 'main', card), 'main', card);
  expect(validateDeckDraft(draft, getCard)).toEqual([]);
  const converted = convertDeckDraft(draft, getCard);
  expect(converted.ok).toBe(true);
  if (!converted.ok) throw new Error(JSON.stringify(converted.problems));
  expect(converted.value.context).toMatchObject({ format: 'OCG', ruleNameGroups: expect.any(Array) });
  expect(converted.value.context.copyLimits).toBeUndefined();
  expect(deckMessages.copyLimitPolicy(converted.value.context)).toContain('適合は未確認です。');
  const overflow = addCard(addCard(draft, 'main', card), 'main', card);
  expect(validateDeckDraft(overflow, getCard)).toMatchObject([{ code: 'same-name-limit' }]);
});
