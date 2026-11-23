import { expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import {
  applyOperations, checkCatalogReferences, createInitialState, createOpening, decodeDeckVersion,
  type ActiveRestriction,
} from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { context, monster, specify, summon } from '../core/helpers/reducerBoards';

const ratpier = 12749;
const darkArmedDragon = 7421;
const ritualMonster = 10;
const cardDb = createCardDb({ version: 1, generatedAt: '2026-11-23T00:00:00Z', cards: [
  { konamiId: darkArmedDragon, name: 'ダーク・アームド・ドラゴン', kinds: ['monster'],
    monsterTypes: ['effect'], hasCompleteMonsterTypes: false },
  { konamiId: ritualMonster, name: '試験用儀式モンスター', kinds: ['monster'],
    monsterTypes: ['ritual'], hasCompleteMonsterTypes: false },
] });
const authored = valueOf(loadAuthoredCatalog());

function createScene(baseId = darkArmedDragon) {
  const deck = valueOf(decodeDeckVersion({
    deckId: 'mixed', revision: '1', registration: 'full', mainTotal: 5, context: { format: 'MD' },
    entries: { main: [{ konamiId: ratpier, copies: 3 }, { konamiId: baseId, copies: 2 }], extra: [], side: [] },
  }));
  const request = specify([ratpier, baseId, ratpier, baseId, ratpier].map(konamiId => ({ kind: 'card', konamiId })));
  const opening = valueOf(createOpening(deck, request));
  const state = createInitialState(opening);
  const { catalog } = assembleCatalog([ratpier, baseId], cardDb, authored);
  return { deck, opening, state, catalog, operationContext: { nodeId: context.nodeId, catalog } };
}

it('opens five registered copies and resolves deck and opening references', () => {
  const { catalog, deck, opening } = createScene();
  expect(opening.hand.map(({ card }) => card.identity)).toEqual(
    [ratpier, darkArmedDragon, ratpier, darkArmedDragon, ratpier].map(konamiId => ({ kind: 'known', konamiId })));
  expect(checkCatalogReferences(deck, catalog)).toEqual([]);
  expect(checkCatalogReferences(opening, catalog)).toEqual([]);
});

it('leaves the base archetype unknown and allows Ratpier through the same exception', () => {
  const { state, operationContext } = createScene();
  const [rat, base] = state.cards;
  const restriction: ActiveRestriction = {
    id: 'archetype-lock', player: 'self', startsAt: 'node:lock', source: rat,
    definition: { key: 'family', action: 'summon', starts: 'application', duration: 'endOfTurn',
      forbidden: { side: 'actor', zones: ['hand'] },
      exceptAny: [{ side: 'actor', zones: ['hand'], attributes: { archetypes: ['十二獣'] } }] },
  };
  const restricted = { ...state, restrictions: [restriction] };
  expect(applyOperations(restricted, [summon(base, monster(base), 'special')], operationContext))
    .toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'selector-fact-unknown' } });
  expect(applyOperations(restricted, [summon(rat, monster(rat), 'special')], operationContext).ok).toBe(true);
});

it('returns insufficient information for a Normal Summon of base CID 7421', () => {
  const { state, operationContext } = createScene();
  const dragon = state.cards[1];
  expect(applyOperations(state, [summon(dragon, monster(dragon), 'normal')], operationContext))
    .toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'summon-type-unknown' } });
});

it('uses a known Ritual type in an incomplete list for a Ritual Summon', () => {
  const { state, operationContext } = createScene(ritualMonster);
  const ritual = state.cards[1];
  const result = applyOperations(state, [summon(ritual, monster(ritual), 'ritual')], operationContext);
  expect(valueOf(result).cards.find(card => card.instanceId === ritual.instanceId)?.location)
    .toEqual(monster(ritual));
});
