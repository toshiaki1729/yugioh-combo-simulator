import { expect, it } from 'vitest';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { createCardDb, type CardData } from '../../src/carddb';
import { applyNode, decodeDeckVersion, listDeckIdentityCandidates } from '../../src/core';
import { convertDeckDraft, createDeckDraft, setFormat, validateDeckDraft } from '../../src/deck';
import { makeRandomOpening, makeSpecifiedOpening } from '../../src/opening';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, step } from '../core/helpers/historyNodes';
import { mainCards, register, registerMain } from '../deck/fixtures';
import { convert, fullDraft, named, pickCards } from '../opening/fixtures';

const archiveLink: CardData = {
  konamiId: 98001, name: '試験リンク', kinds: ['monster'], monsterTypes: ['link'],
};
const extraCards = Array.from({ length: 6 }, (_, index) => ({ ...archiveLink,
  konamiId: archiveLink.konamiId + index, name: `試験リンク ${index + 1}` }));
const limited: CardData = {
  konamiId: 9455, name: '増殖するＧ', kinds: ['monster'], monsterTypes: ['effect'], level: 2,
};
const database = createCardDb({ version: 1, generatedAt: 'test',
  cards: [...extraCards, limited, ...mainCards] });
const paper = setFormat(createDeckDraft('paper-audit'), 'OCG');

function convertAuditDeck(draft: typeof paper) {
  const result = convertDeckDraft(draft, database.getCard);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.value;
}

it('[B01] accepts Main Deck endpoints and blocks 39 and 61 in registration and conversion', () => {
  for (const size of [39, 40, 60, 61]) {
    const draft = registerMain(paper, size);
    const result = convertDeckDraft(draft, database.getCard);
    if (size === 40 || size === 60) {
      expect(validateDeckDraft(draft, database.getCard)).toEqual([]);
      expect(result).toMatchObject({ ok: true, value: { mainTotal: size } });
    } else {
      const problem = { code: 'full-main-size', section: 'main' };
      expect(validateDeckDraft(draft, database.getCard)).toMatchObject([problem]);
      expect(result).toMatchObject({ ok: false, problems: [problem] });
    }
  }
});

it('[B01.Extra] [B01.Side] enforces the separate 15-card limits during registration and conversion', () => {
  const empty = registerMain(paper, 40);
  expect(convertDeckDraft(empty, database.getCard)).toMatchObject({ ok: true,
    value: { entries: { extra: [], side: [] } } });
  for (const section of ['extra', 'side'] as const) {
    const legal = extraCards.slice(0, 5).reduce((draft, card) => register(draft, section, card, 3), empty);
    expect(validateDeckDraft(legal, database.getCard)).toEqual([]);
    expect(convertDeckDraft(legal, database.getCard).ok).toBe(true);
    const illegal = register(legal, section, extraCards[5], 1);
    const sizeError = { code: 'section-size-limit', section };
    expect(validateDeckDraft(illegal, database.getCard)).toMatchObject([sizeError]);
    expect(convertDeckDraft(illegal, database.getCard)).toMatchObject({ ok: false, problems: [sizeError] });
  }
});

it('[B01.PrintedLimit] combines ordinary same-name copies across registration sections', () => {
  const extra = register(registerMain(paper, 40), 'extra', archiveLink, 2);
  const three = register(extra, 'side', archiveLink, 1);
  const four = register(three, 'side', archiveLink, 2);
  expect(convertDeckDraft(three, database.getCard).ok).toBe(true);
  expect(validateDeckDraft(four, database.getCard)).toMatchObject([{ code: 'same-name-limit' }]);
  expect(convertDeckDraft(four, database.getCard).ok).toBe(false);
});

it('[B01.PinnedLimits] enforces a supplied one-copy limit across sections in the core decoder', () => {
  const base = convertAuditDeck(register(registerMain(paper, 39), 'main', limited, 1));
  const context = { format: 'OCG', list: '2026年10月1日適用', effectiveDate: '2026-10-01',
    copyLimits: [{ konamiId: limited.konamiId, maximum: 1 }] } as const;
  expect(decodeDeckVersion({ ...base, context })).toMatchObject({ ok: true });
  expect(decodeDeckVersion({ ...base, context, entries: { ...base.entries,
    side: [{ konamiId: limited.konamiId, copies: 1 }] } })).toMatchObject({ ok: false,
    diagnostic: { code: 'copy-limit-exceeded', path: ['entries', 'side', 0, 'copies'] } });
});

it('[B01.HiddenCopies] refuses a fourth copy when three copies are known across Main and Side', () => {
  const make = (copies: number) => convertAuditDeck({ ...paper, registration: 'partial',
    entries: { main: [], extra: [], side: [{ konamiId: 100, copies }] } });
  const catalog = assembleCatalog([100], database, { cards: [], evidence: [] }).catalog;
  for (const copies of [2, 3]) {
    const deck = make(copies);
    const { state } = valueOf(makeRandomOpening(deck, 'opening', () => 0));
    const slot = state.cards.find(card => card.location.zone === 'deck')!;
    const candidates = listDeckIdentityCandidates(state, 100, catalog);
    const premise = { kind: 'assumeDeckIdentity', instanceId: slot.instanceId, konamiId: 100,
      cardName: database.getCard(100)!.name, assumptions: [], evidenceIds: [] } as const;
    const before = structuredClone(state);
    const result = applyNode(state, { ...step(state, 'node:assume', { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: 'window:assume' } }, { premises: [premise],
      clauses: [clause('assume', 'procedure')] }),
      versions: { rules: '1', evaluator: '7', definitions: [] } }, catalog);
    expect(candidates.includes(slot.instanceId)).toBe(copies === 2);
    if (copies === 2) {
      expect(result).toMatchObject({ ok: true });
    } else {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'deck-identity-invalid' } });
    }
    expect(state).toEqual(before);
  }
});

it('[B02.OpeningHand] [B02.LifePoints] [B06] starts both opening methods in Main Phase 1 with five cards and full LP', () => {
  const deck = convert(fullDraft);
  const picks = pickCards(deck, [named(0), named(0), named(1), named(1), named(2)]);
  for (const { opening, state } of [valueOf(makeSpecifiedOpening(deck, picks, 'opening')),
    valueOf(makeRandomOpening(deck, 'opening', () => 0))]) {
    expect(opening.hand).toHaveLength(5);
    expect(opening.remaining.main).toHaveLength(35);
    expect(opening.remaining.side).toHaveLength(1);
    expect(state).toMatchObject({ turn: 1, turnPlayer: 'self', phase: 'main1',
      players: { self: { lifePoints: 8000, remainingDeckCount: 35 }, opponent: { lifePoints: 8000 } } });
    expect(state.cards.filter(card => card.location.zone === 'hand')).toHaveLength(5);
  }
});
