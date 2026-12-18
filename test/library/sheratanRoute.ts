import artmage from '../../data/catalog/artmage.json';
import constellar from '../../data/catalog/constellar.json';
import { createCardDb } from '../../src/carddb';
import { decodeCatalog, startOpening, type DeckVersion } from '../../src/core';
import { BASELINE_BRANCH_ID, createRouteBook, openBookBranch, recordBookLanding } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { instance } from '../moves/routeChoices';
import { playBook } from '../moves/windowForkScene';

export function makeSheratanRoute() {
  const catalog = valueOf(decodeCatalog({ ...constellar,
    evidence: [...constellar.evidence, ...artmage.evidence] }));
  const { konamiId, name, attributes } = catalog.cards[0];
  const database = createCardDb({ version: 1, generatedAt: 'test', cards: [
    { konamiId, name, kinds: ['monster'], level: attributes.level, monsterTypes: ['effect'] },
  ] });
  const deck: DeckVersion = { deckId: 'sheratan', revision: '1', context: { format: 'MD' },
    registration: 'partial', mainTotal: 40, entries: {
      main: [{ konamiId, copies: 3, certainty: 'exact' }], extra: [], side: [],
    } };
  const other = { card: { kind: 'unregistered' }, use: 'available' } as const;
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'opening',
    hand: [{ card: { kind: 'card', konamiId }, use: 'available' }, other, other, other, other] }));
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const start = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, database.getCard));
  const source = instance(start.session, konamiId);
  const effect = 'search-on-normal-summon';
  const summoned = playBook(start, { kind: 'procedure', procedure: 'normal' },
    { source, slot: 0, trigger: { source, effect } });
  const active = playBook(summoned, { kind: 'activation', source }, { effect });
  const resolved = playBook(active, { kind: 'resolution' },
    { cards: { search: instance(start.session, konamiId, 2) } });
  return valueOf(recordBookLanding(resolved));
}
