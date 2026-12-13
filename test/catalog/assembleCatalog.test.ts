import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createCardDb, decodeCardDb, type CardData } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { checkCatalogReferences, decodeCatalog } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';

const authored = valueOf(loadAuthoredCatalog());
const generatedAt = '2026-11-23T00:00:00Z';
const base: CardData = { konamiId: 10, name: '試験用カード', kinds: ['monster'] };
function createIndex(cards: CardData[]) {
  return createCardDb({ version: 1, generatedAt, cards });
}

it('resolves off-deck references for 21423 alongside a requested base card', () => {
  const { catalog, requested } = assembleCatalog([21423, 10], createIndex([base]), authored);
  expect(requested.has(21444)).toBe(false);
  expect(catalog.cards.find(card => card.konamiId === 21444)).toBeDefined();
  expect(valueOf(decodeCatalog(catalog))).toStrictEqual(catalog);
  expect(checkCatalogReferences(catalog, catalog)).toStrictEqual([]);
});

it('keeps Ram and all authored evidence and counts only current effects', () => {
  const { requested, catalog } = assembleCatalog([12753, 12749], createIndex([]), authored);
  expect(requested.get(12753)).toEqual({ source: 'authored', hasEffectDefinitions: false });
  expect(requested.get(12749)).toEqual({ source: 'authored', hasEffectDefinitions: true });
  expect(catalog).toStrictEqual(authored);
  const ratpier = authored.cards.find(card => card.konamiId === 12749)!;
  const old = { ...ratpier, effects: [], previousEffects: ratpier.effects };
  const replay = assembleCatalog([12749], createIndex([]), { ...authored, cards: [old] });
  expect(replay.catalog.cards).toEqual([old]);
  expect(replay.requested.get(12749)?.hasEffectDefinitions).toBe(false);
});

it('adds one base per CID with only the available facts', () => {
  const source = createIndex([
    { ...base, kana: 'てすと', monsterTypes: ['link'], hasCompleteMonsterTypes: false,
      race: 'ドラゴン族', attribute: 'dark', linkArrows: ['top'] },
    { konamiId: 11, name: '速攻魔法', kinds: ['spell'], property: 'quickPlay' },
    { konamiId: 12, name: '魔法', kinds: ['spell'] },
    { ...base, konamiId: 13, rank: 4 }, { ...base, konamiId: 14, level: 0 },
    { konamiId: 15, name: '罠', kinds: ['trap'], property: 'continuous' },
  ]);
  const { catalog, requested, diagnostics } = assembleCatalog([10, 11, 10, 12, 13, 14, 15],
    source, { cards: [], evidence: [] });
  const definition = { konamiId: 10, name: base.name, revision: generatedAt, aliases: [],
    effects: [], evidenceIds: [], attributes: { kinds: ['monster'], hasCompleteMonsterTypes: false } };
  expect(catalog.cards).toStrictEqual([
    { ...definition, attributes: { ...definition.attributes, monsterTypes: ['link'],
      race: 'ドラゴン族', attribute: 'dark', linkArrows: ['top'] } },
    { ...definition, konamiId: 11, name: '速攻魔法', attributes: { kinds: ['spell'] },
      isQuickPlaySpell: true, isFieldSpell: false },
    { ...definition, konamiId: 12, name: '魔法', attributes: { kinds: ['spell'] } },
    { ...definition, konamiId: 13, attributes: { ...definition.attributes, rank: 4 } },
    { ...definition, konamiId: 14, attributes: { ...definition.attributes, level: 0 } },
    { ...definition, konamiId: 15, name: '罠', attributes: { kinds: ['trap'] }, isCounterTrap: false },
  ]);
  expect(requested.size).toBe(6);
  expect([...requested.values()]).toEqual(Array(6).fill({ source: 'base', hasEffectDefinitions: false }));
  expect(diagnostics).toEqual([]);
});

it('carries known Trap subtypes into base and authored definitions and preserves unknown subtypes', () => {
  const data = { ...base, kinds: ['trap'] as const };
  const source = createIndex([{ ...data, property: 'counter' }, { ...data, konamiId: 11 },
    { ...data, konamiId: 12, property: 'counter' }, { ...data, konamiId: 13, property: 'counter' }]);
  const authoredTrap = { konamiId: 12, name: data.name, aliases: [], revision: '1', effects: [],
    evidenceIds: [], attributes: { kinds: data.kinds } };
  const explicit = { ...authoredTrap, konamiId: 13, isCounterTrap: false };
  const { catalog } = assembleCatalog([10, 11], source, { cards: [authoredTrap, explicit], evidence: [] });
  expect(catalog.cards.map(card => card.isCounterTrap)).toEqual([true, false, true, undefined]);
  expect(catalog.cards[1]).toBe(explicit);
});

it('round-trips Field Spell classification for base and authored cards', () => {
  const spell = { ...base, kinds: ['spell'] as const };
  const authoredSpell = { konamiId: 12, name: spell.name, aliases: [], revision: '1',
    effects: [], evidenceIds: [], attributes: { kinds: spell.kinds } };
  const source = createIndex([{ ...spell, property: 'field' }, { ...spell, konamiId: 11 },
    { ...spell, konamiId: 12, property: 'field' }, { ...spell, konamiId: 13, property: 'normal' }]);
  const { catalog } = assembleCatalog([10, 11], source, {
    cards: [authoredSpell, { ...authoredSpell, konamiId: 13 }], evidence: [],
  });
  expect(valueOf(decodeCatalog(catalog))).toStrictEqual(catalog);
  expect(catalog.cards.map(card => card.isFieldSpell)).toEqual([true, false, true, undefined]);
});

it('distinguishes missing requests from authored cards absent from card data', () => {
  const ram = authored.cards.find(card => card.konamiId === 12753)!;
  const { catalog, requested, diagnostics } = assembleCatalog([99, 12753, 10, 99], createIndex([base]),
    { cards: [ram], evidence: authored.evidence });
  expect([...requested.keys()]).toEqual([99, 12753, 10]);
  expect(requested.get(99)).toEqual({ source: 'missing', hasEffectDefinitions: false });
  expect(catalog.cards.map(card => card.konamiId)).toEqual([12753, 10]);
  expect(catalog.cards[0]).toBe(ram);
  expect(diagnostics).toEqual([
    { code: 'authored-card-missing-from-data', konamiId: 12753, reason: expect.stringContaining(ram.name) },
    { code: 'missing-requested-card', konamiId: 99, reason: expect.stringContaining('CID 99') },
  ]);
});

it('reports each conflicting known fact even outside the request and keeps the authored definition', () => {
  const card = { konamiId: 10, name: base.name, aliases: [], revision: '1', effects: [], evidenceIds: [], attributes: {
    kinds: ['spell'] as const, race: '獣族', attribute: 'earth', level: 3, rank: 1,
  } };
  const source = createIndex([{ ...base, race: 'ドラゴン族', attribute: 'dark', level: 7, rank: 2 }]);
  const result = assembleCatalog([], source, { cards: [card], evidence: [] });
  expect(result.catalog.cards[0]).toBe(card);
  expect(result.diagnostics.map(notice => notice.field)).toEqual(['kinds', 'race', 'attribute', 'level', 'rank']);
  for (const notice of result.diagnostics) {
    expect(notice).toMatchObject({ code: 'authored-fact-mismatch', konamiId: 10 });
    expect(notice.reason).toContain(card.name);
    expect(notice.reason).toContain(notice.field!);
  }
  const unknown = { ...card, attributes: { kinds: ['monster'] as const, level: 7 } };
  expect(assembleCatalog([], source, { cards: [unknown], evidence: [] }).diagnostics).toEqual([]);
  expect(assembleCatalog([], createIndex([base]), { cards: [unknown], evidence: [] }).diagnostics).toEqual([]);
});

it('checks all authored facts against the generated Japanese card data', () => {
  const input = readFileSync(new URL('../../public/data/cards.ja.json', import.meta.url), 'utf8');
  const decoded = decodeCardDb(JSON.parse(input));
  if (!decoded.ok) throw new Error(decoded.reason);
  expect(assembleCatalog([], createCardDb(decoded.value), authored).diagnostics).toEqual([]);
});
