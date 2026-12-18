import { expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { rejudgeSavedRevision } from '../../src/library';
import { recordBookLanding } from '../../src/moves';
import { listRejudgmentLines } from '../../src/ui/viewer/rejudgmentRows';
import { viewerMessages as words } from '../../src/ui/viewer/viewerMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { roundTrip } from '../library/roundTrip';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';

function rebuild(cardIds: number[], change: (konamiId: number) => 'keep' | 'drop' | 'special') {
  const cards = cardIds.map(id => db.getCard(id)!).filter(card => change(card.konamiId) !== 'drop')
    .map(card => (change(card.konamiId) === 'special'
      ? { ...card, monsterTypes: ['special' as const] } : card));
  const rebuilt = createCardDb({ version: 1, generatedAt: 'new-generation',
    specialSummonList: { checkedAt: '2026-12-13', count: 2 }, cards });
  return assembleCatalog(cardIds, rebuilt, { cards: [], evidence: [] }).catalog;
}

it('lists a stopped replay, the changed move by its position and the changed card facts', () => {
  const start = fromSession(scene());
  const source = start.session.opening.hand[0].card.instanceId;
  const summoned = playBook(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const landed = valueOf(recordBookLanding(summoned));
  const saved = roundTrip(landed.book, landed.session.catalog);
  const ids = saved.catalog.cards.map(card => card.konamiId);
  const current = rebuild(ids, id => {
    if (id === 90002) return 'drop';
    return id === 90001 ? 'special' : 'keep';
  });
  const report = valueOf(rejudgeSavedRevision(saved, landed.ref.id, current));
  const lines = listRejudgmentLines(saved, landed.ref.id, report, current);
  const summary = summoned.session.nodes[0].historical.summary;
  const before = summoned.session.nodes[0].historical.judgment.status;
  const changed = report.changed[0].current.judgment.status;
  expect(lines[0]).toBe(words.blockedAt(report.blockedAt!.reason));
  expect(lines).toContain(words.changed(words.move(1, summary), before, changed));
  const name = (id: number) => saved.catalog.cards.find(card => card.konamiId === id)!.name;
  expect(lines.slice(-2)).toEqual([
    words.cardChanges.removed(name(90002)), words.cardChanges.changed(name(90001)),
  ]);
});

it('lists nothing when the current definitions judge the branch as recorded', () => {
  const { book, ref, session } = fromSession(scene());
  const saved = roundTrip(book, session.catalog);
  const report = valueOf(rejudgeSavedRevision(saved, ref.id, session.catalog));
  expect(listRejudgmentLines(saved, ref.id, report, session.catalog)).toEqual([]);
});
