import { expect, it } from 'vitest';
import {
  checkCatalogReferences, createRouteArchive, decodeCatalog, readArchive, replayBranch, startOpening,
  type Catalog, type DeckVersion, type EffectReference, type HistoryNode,
} from '../../src/core';
import { createMonsterPlacement, locateCard, recordAppliedClause } from '../fixtures/routes/records';
import { valueOf } from './helpers/branchRoute';
import { createFixtureHistory } from './helpers/fixtureHistory';
import { hand, move, summon } from './helpers/reducerBoards';

const files = Object.values(import.meta.glob<{ cards: unknown[]; evidence: unknown[] }>(
  '../../data/catalog/*.json', { eager: true, import: 'default' },
));
const catalog = valueOf(decodeCatalog({
  cards: files.flatMap(file => file.cards), evidence: files.flatMap(file => file.evidence),
}));
const sheratan = 9807;
const effect: EffectReference = { konamiId: sheratan, effectKey: 'search-on-normal-summon',
  revision: '2', printedLabel: '①', domain: 'monster' };
const deck: DeckVersion = {
  deckId: 'constellar', revision: '1', registration: 'partial', mainTotal: 40, context: { format: 'OCG' },
  entries: { main: [{ konamiId: sheratan, copies: 3, certainty: 'exact' }], extra: [], side: [] },
};

function recordSearch(definitions: Catalog, quantity: number) {
  const { state, opening } = valueOf(startOpening(deck, { method: 'specified', id: 'sheratan-opening',
    hand: [{ card: { kind: 'card', konamiId: sheratan }, use: 'available' },
      ...Array.from({ length: 4 }, () => ({ card: { kind: 'unregistered' }, use: 'reserved' } as const))] }));
  const nodes: HistoryNode[] = [];
  const history = createFixtureHistory(state, definitions, nodes, 'card-9807');
  const starter = opening.hand[0].card.instanceId;
  const field = createMonsterPlacement('occurrence:sheratan', 0);
  const source = locateCard(starter, field);
  history.commit({ id: 'node:summon', summary: '《セイクリッド・シェラタン》を通常召喚しました。',
    definitions: [effect], lifecycle: { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: 'window:summon' }, triggerOrder: [{ source, effect }] },
    clauses: [recordAppliedClause('normal-summon', 'procedure', [summon(locateCard(starter, hand), field, 'normal')])] });
  history.activate('search', source, effect, '《セイクリッド・シェラタン》の①の効果を発動しました。');
  history.pass('search');
  const selected = history.state.cards.filter(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === sheratan).slice(0, quantity);
  expect(selected).toHaveLength(quantity);
  const selectedIds = selected.map(card => card.instanceId);
  history.resolve('search', [
    recordAppliedClause('search', 'resolution', selected.map(card => move(card, hand, 'addToHand', 'effect')),
      [{ kind: 'cards', choiceKey: 'monster', cards: selectedIds }]),
    recordAppliedClause('reveal', 'resolution', selectedIds.map(id => ({
      kind: 'reveal', card: locateCard(id, hand), toPlayer: 'opponent',
    }))),
    recordAppliedClause('shuffle', 'resolution', [{ kind: 'shuffle', player: 'self', outcome: 'unknown' }]),
  ], '選んだモンスターを相手に見せて手札に加え、デッキをシャッフルしました。');
  history.close('search');
  const saved = valueOf(createRouteArchive({
    id: 'branch:sheratan', revision: '1', tip: 'node:close-search', openingId: opening.id,
    context: deck.context, fork: null, memo: [], criticalWindows: [],
  }, { decks: [deck], openings: [opening], nodes, evidence: definitions.evidence }));
  expect(checkCatalogReferences(saved, definitions)).toEqual([]);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(saved))));
  expect(archive.diagnostics).toEqual([]);
  return { archive, selectedIds, starter };
}

it('loads Sheratan and its cited search clauses through the combined catalog decoder', () => {
  expect(checkCatalogReferences(catalog, catalog)).toEqual([]);
  const card = catalog.cards.find(card => card.konamiId === sheratan)!;
  expect(card.name).toBe('セイクリッド・シェラタン');
  expect(card.effects).toHaveLength(1);
  const [search] = card.effects;
  expect(search).toMatchObject(effect);
  expect(search.clauses.map(clause => clause.capability)).toEqual(['supported', 'supported', 'supported']);
  expect(catalog.evidence).toContainEqual(expect.objectContaining({ id: 'card-9807', kind: 'cardText',
    url: 'https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=9807' }));
  const evidenceIds = new Set(catalog.evidence.map(entry => entry.id));
  for (const id of [...card.evidenceIds, ...search.evidenceIds, ...search.clauses.map(clause => clause.evidenceId)]) {
    expect(evidenceIds.has(id)).toBe(true);
  }
});

it('replays one activation and one resolution that adds and reveals a second Sheratan', () => {
  const { archive, selectedIds, starter } = recordSearch(catalog, 1);
  const route = valueOf(replayBranch(archive, archive.index.baseline, catalog));
  expect(route.path.map(node => node.lifecycle.kind)).toEqual(['procedure', 'activate', 'pass', 'resolve', 'closeChain']);
  expect(route.judgments).toContainEqual(expect.objectContaining({ status: '合法',
    finding: expect.objectContaining({ nodeId: 'node:search', code: 'binding-complete' }) }));
  expect(route.judgments).toContainEqual(expect.objectContaining({ status: '合法',
    finding: expect.objectContaining({ nodeId: 'node:resolve-search', code: 'binding-complete' }) }));
  expect(route.state.manualNodeIds).toEqual([]);
  expect(route.state.cards.find(card => card.instanceId === starter)?.location.zone).toBe('monster');
  expect(route.state.cards.find(card => card.instanceId === selectedIds[0])).toMatchObject({
    identity: { kind: 'known', konamiId: sheratan }, location: hand, knownTo: expect.arrayContaining(['opponent']),
  });
  expect(route.state.players.self.remainingDeckCount).toBe(34);
});

it('rejects a two-card search in Japanese and accepts the same archive when only the maximum changes', () => {
  const copy = structuredClone(catalog);
  const search = copy.cards.find(card => card.konamiId === sheratan)!.effects[0].clauses
    .find(clause => clause.key === 'search')!;
  const [choice] = search.choices;
  if (choice.kind !== 'cards') throw new Error('Expected a card selection');
  expect([choice.minimum, choice.maximum]).toEqual([1, 1]);
  choice.maximum = 2;
  const expanded = valueOf(decodeCatalog(copy));
  const { archive, selectedIds } = recordSearch(expanded, 2);
  expect(replayBranch(archive, archive.index.baseline, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-quantity-invalid', nodeId: 'node:resolve-search', clauseKey: 'search',
      reason: 'この手順で記録した数が、効果で指定された範囲に収まりません。' },
  });
  const route = valueOf(replayBranch(archive, archive.index.baseline, expanded));
  for (const id of selectedIds) {
    expect(route.state.cards.find(card => card.instanceId === id)).toMatchObject({
      location: hand, knownTo: expect.arrayContaining(['opponent']),
    });
  }
  expect(route.state.players.self.remainingDeckCount).toBe(33);
});
