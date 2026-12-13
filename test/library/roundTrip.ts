import { expect } from 'vitest';
import { matchesRecord, type Catalog } from '../../src/core';
import { createDeckDraft } from '../../src/deck';
import { encodeLibrary, exportLibrary, parseLibraryExport, readLibrary } from '../../src/library';
import type { RouteBook } from '../../src/moves';
import { createDeckWarningSetting } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';

export function roundTrip(book: RouteBook, catalog: Catalog) {
  const records = valueOf(encodeLibrary({
    environments: [],
    decks: [{ name: '試験用', draft: createDeckDraft(book.deck.deckId),
      warnings: createDeckWarningSetting(), revision: '1' }],
    routes: [{ id: 'route', title: '展開', book, catalog }],
  }));
  const text = valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: '2026-12-13T00:00:00Z' }));
  const saved = valueOf(parseLibraryExport(text));
  expect(saved.records).toEqual(records);
  const library = readLibrary(saved.records);
  expect(library.problems).toEqual([]);
  expect(library.routes).toHaveLength(1);
  const [route] = library.routes;
  expect(matchesRecord(route.book, book)).toBe(true);
  expect(route.book).toEqual(book);
  return { ...route, records, text };
}
