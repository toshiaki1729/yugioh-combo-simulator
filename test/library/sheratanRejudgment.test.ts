import { expect, it } from 'vitest';
import { decodeCatalog, type Catalog } from '../../src/core';
import {
  importLibraryRecords, openSavedBranch, parseLibraryExport, readLibrary, rejudgeSavedRevision,
} from '../../src/library';
import { rejudgeBookRevision } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { roundTrip } from './roundTrip';
import { makeSheratanRoute } from './sheratanRoute';

it('finds no changes on the reported Sheratan route before and after export and import', () => {
  const { book, ref, session } = makeSheratanRoute();
  expect(session.nodes.map(node => node.executable.lifecycle.kind))
    .toEqual(['procedure', 'activate', 'pass', 'resolve', 'closeChain']);
  const { text } = roundTrip(book, session.catalog);
  const exported = valueOf(parseLibraryExport(text));
  const imported = readLibrary(valueOf(importLibraryRecords({}, exported.records)));
  expect(imported.problems).toEqual([]);
  const [saved] = imported.routes;
  const reopened = valueOf(openSavedBranch(saved, ref.id, session.getCard));
  expect(reopened.session.state).toEqual(session.state);
  expect(reopened.session.nodes).toEqual(session.nodes);
  for (const report of [
    valueOf(rejudgeBookRevision(book, ref, session.catalog)),
    valueOf(rejudgeSavedRevision(saved, reopened.ref, session.catalog, session.getCard)),
  ]) {
    expect(report.blockedAt).toBeUndefined();
    expect(report.awaitingRecheck).toEqual([]);
    expect(report.changed).toEqual([]);
    expect(report.wordingOnly.map(row => row.nodeId)).toEqual([]);
  }
});

function reviseSearch(catalog: Catalog, count: 1 | 2) {
  const [card] = catalog.cards;
  const [effect] = card.effects;
  expect(effect.revision).toBe('2');
  const clauses = effect.clauses.map(clause => {
    if (clause.key !== 'search') return clause;
    const choices = clause.choices.map(choice => choice.kind === 'cards'
      ? { ...choice, minimum: count, maximum: count } : choice);
    return { ...clause, choices };
  });
  return valueOf(decodeCatalog({ ...catalog, cards: [{ ...card,
    previousEffects: [...card.previousEffects ?? [], effect],
    effects: [{ ...effect, revision: '3', clauses }],
  }] }));
}

it('ignores a revision bump alone for Sheratan', () => {
  const { book, ref, session } = makeSheratanRoute();
  const saved = roundTrip(book, session.catalog);
  const report = valueOf(rejudgeSavedRevision(saved, ref, reviseSearch(session.catalog, 1)));
  expect(report.blockedAt).toBeUndefined();
  expect(report).toMatchObject({ changed: [], wordingOnly: [], awaitingRecheck: [], cardChanges: [] });
});

it('changes only the resolution of action three for the two-card Sheratan rehearsal', () => {
  const { book, ref, session } = makeSheratanRoute();
  const saved = roundTrip(book, session.catalog);
  const report = valueOf(rejudgeSavedRevision(saved, ref, reviseSearch(session.catalog, 2)));
  const [, resolution, close] = session.actions[2].nodeIds;
  expect(book.nodes[resolution].historical.summary).toBe('セイクリッド・シェラタンを手札に加えました。');
  expect(book.nodes[close].executable.lifecycle.kind).toBe('closeChain');
  expect(report.changed).toMatchObject([{
    nodeId: resolution,
    previous: { judgment: { status: '合法', finding: { code: 'binding-complete' } } },
    current: { judgment: { status: 'ルール上不可能', finding: { code: 'clause-quantity-invalid' } } },
  }]);
  expect(report.blockedAt?.nodeId).toBe(resolution);
  expect(report.awaitingRecheck).toMatchObject([{ nodeId: close, blockedBy: resolution }]);
  expect(report.wordingOnly.map(row => row.nodeId)).toEqual([]);
  expect(saved.book).toEqual(book);
});
