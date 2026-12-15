// npx vitest bench --configLoader native --run --project node test/library/pendingLog.bench.ts
import { randomUUID } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { bench, vi } from 'vitest';
import { createDeckDraft } from '../../src/deck';
import { encodeLibrary, readLibrary } from '../../src/library';
import * as moves from '../../src/moves';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { createDeckWarningSetting } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import { fixtureCatalog, makeMediusBook } from '../moves/bookMedius';

// 手順の組み立てと保存用の変換は計測から外す。分岐は最初の一手で公開する。
function collectSaves() {
  const create = vi.spyOn(moves, 'createRouteBook');
  const commit = vi.spyOn(moves, 'commitBookAction');
  const land = vi.spyOn(moves, 'recordBookLanding');
  makeMediusBook();
  const opening = valueOf<moves.RouteBook>(create.mock.results[0].value);
  const updates = [commit, land].flatMap(({ mock }) => mock.results.map((result, index) => ({
    order: mock.invocationCallOrder[index], editor: valueOf<moves.BookEditor>(result.value),
  }))).sort((left, right) => left.order - right.order);
  vi.restoreAllMocks();
  const deckId = opening.deck.deckId;
  const decks = [{ name: '試験用', draft: createDeckDraft(deckId),
    warnings: createDeckWarningSetting(), revision: '1' }];
  const editors = [{ book: opening, ref: { id: moves.BASELINE_BRANCH_ID } },
    ...updates.map(row => row.editor)];
  return editors.map(({ book, ref }) => ({
    selection: { deckId, routeId: 'route', branchId: ref.id },
    records: valueOf(encodeLibrary({ environments: [], decks,
      routes: [{ id: 'route', title: '展開', book, catalog: fixtureCatalog }] })),
  }));
}

const saves = collectSaves();

bench('signed-out Medius route through four landings', async () => {
  const store = createIndexedDbStore('benchmark', new IDBFactory());
  const times = [];
  let base = await store.read(null, 'tab');
  for (const { records, selection } of saves) {
    const id = randomUUID();
    const start = performance.now();
    base = await store.commit(null, 'tab', base, records, selection, id);
    times.push(performance.now() - start);
    if (base.refusal || base.conflict) throw Error('Unexpected save refusal');
  }
  const snapshot = await store.read(null, 'tab');
  await store.close();
  const { routes, problems } = readLibrary(snapshot.records);
  if (problems.length) throw Error('Unexpected unreadable record');
  const { book } = routes[0];
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  const ordered = [...times].sort((left, right) => left - right);
  const percentile = (fraction: number) => ordered[Math.ceil(ordered.length * fraction) - 1];
  console.log({
    commits: times.length, nodes: Object.keys(book.nodes).length,
    branches: Object.keys(book.heads).length, changes: snapshot.pending.length,
    pendingBytes: bytes(snapshot.pending), recordBytes: bytes(snapshot.records),
    snapshotBytes: bytes(snapshot), medianMs: percentile(0.5), p95Ms: percentile(0.95),
    lastMs: times.at(-1),
  });
}, { time: 0, iterations: 1, warmupTime: 0, warmupIterations: 0 });
