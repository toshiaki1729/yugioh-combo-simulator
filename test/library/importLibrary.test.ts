import { expect, it } from 'vitest';
import { createDeckDraft } from '../../src/deck';
import {
  applyLibraryImport, encodeLibrary, exportLibrary, parseLibraryExport, previewLibraryImport,
  readLibrary, recordKey,
  type Library, type LibraryRecords,
} from '../../src/library';
import {
  BASELINE_BRANCH_ID, commitBareProcedure, commitBookAction, createRouteBook, openBookBranch,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, scene } from '../moves/scene';

const { deck, opening, catalog, getCard } = scene();
const initial = valueOf(createRouteBook(deck, opening, catalog));
const start = valueOf(openBookBranch(initial, BASELINE_BRANCH_ID, catalog, getCard));
const { book } = valueOf(commitBookAction(start, session => commitBareProcedure(session, {
  kind: 'normal', materials: [], card: opening.hand[0].card.instanceId, destination: monster(0),
})));
const environment = { id: 'env', name: '環境', revision: 1, cardIds: [90001] };
const header = { name: 'デッキ', revision: '1',
  draft: { ...createDeckDraft(deck.deckId), partialMainSize: NaN },
  warnings: { environmentId: environment.id, additions: [90002], removals: [] } };
const route = { id: 'route', title: 'ルート', book, catalog };
const environmentKey = recordKey('environment', environment.id);
const deckKey = recordKey('deck', deck.deckId);
const routeKey = recordKey('route', route.id);
const nodeId = Object.values(book.nodes)[0].executable.id;
const nodeKey = recordKey('node', route.id, nodeId);
const keys = [environmentKey, deckKey, routeKey];

function encode(changes: Partial<Library> = {}) {
  return valueOf(encodeLibrary({
    environments: [environment], decks: [header], routes: [route], ...changes,
  }));
}

const current = encode();
const incoming = encode({
  environments: [{ ...environment, name: '追加先' }],
  decks: [{ ...header, name: '別の名前' }],
  routes: [{ ...route, title: '別のルート' }],
});
const copyAll = { [environmentKey]: 'copy', [deckKey]: 'copy', [routeKey]: 'copy' } as const;

function checkUnchanged(result: LibraryRecords) {
  for (const [key, raw] of Object.entries(current)) expect(result[key]).toBe(raw);
}

it('imports into an empty owner byte for byte and reports equal records by ID', () => {
  const damaged = { ...incoming, [nodeKey]: ' { ' };
  expect(valueOf(applyLibraryImport({}, damaged))).toEqual(damaged);
  const same = { ...current, [deckKey]: JSON.stringify(JSON.parse(current[deckKey]), null, 2) };
  const preview = previewLibraryImport(current, same);
  expect(preview.map(row => row.key)).toEqual(keys);
  expect(preview.every(row => row.status === 'present')).toBe(true);
  expect(preview.flatMap(row => row.collisions.map(item => item.key)).sort())
    .toEqual(Object.keys(current).sort());
  expect(valueOf(applyLibraryImport(current, same))).toEqual(current);
});

it('requires decisions for different content and never overwrites a skipped or copied ID', () => {
  const preview = previewLibraryImport(current, incoming);
  expect(preview.map(row => row.status)).toEqual(['conflict', 'conflict', 'conflict']);
  expect(applyLibraryImport(current, incoming)).toMatchObject({
    ok: false, diagnostic: { code: 'import-decision-required' },
  });
  const skip = { [environmentKey]: 'skip', [deckKey]: 'skip', [routeKey]: 'skip' } as const;
  expect(valueOf(applyLibraryImport(current, incoming, skip))).toEqual(current);
  const merged = valueOf(applyLibraryImport(current, incoming, copyAll));
  checkUnchanged(merged);
  const loaded = readLibrary(merged);
  expect(loaded.problems).toEqual([]);
  const copy = loaded.routes.find(row => row.id !== route.id)!;
  const deckCopy = loaded.decks.find(row => row.draft.deckId !== deck.deckId)!;
  const environmentCopy = loaded.environments.find(row => row.id !== environment.id)!;
  expect(environmentCopy.name).toBe('追加先');
  expect(deckCopy.warnings.environmentId).toBe(environmentCopy.id);
  expect(deckCopy.draft.partialMainSize).toBeNaN();
  expect(copy.title).toBe('別のルート');
  expect(copy.book.deck.deckId).toBe(deckCopy.draft.deckId);
  expect(copy.book.opening.deck).toEqual({ deckId: deckCopy.draft.deckId, revision: deck.revision });
  expect(copy.book.nodes).toEqual(book.nodes);
  expect(copy.book.revisions).toEqual(book.revisions);
  expect(valueOf(openBookBranch(copy.book, BASELINE_BRANCH_ID, copy.catalog, getCard))
    .session.nodes).toHaveLength(1);
});

it('detects a conflict only in a child record and preserves damaged bytes in the copy', () => {
  const raw = '  {"value": "partial"   ';
  const damaged = { ...current, [nodeKey]: raw };
  const preview = previewLibraryImport(current, damaged);
  expect(preview.map(row => row.status)).toEqual(['present', 'present', 'conflict']);
  expect(preview[2].collisions.filter(item => item.status === 'conflict'))
    .toEqual([{ key: nodeKey, status: 'conflict' }]);
  const merged = valueOf(applyLibraryImport(current, damaged, { [routeKey]: 'copy' }));
  checkUnchanged(merged);
  const copied = readLibrary(merged).routes.find(row => row.id !== route.id)!;
  expect(merged[recordKey('node', copied.id, nodeId)]).toBe(raw);
  expect(copied.book.deck.deckId).toBe(deck.deckId);
});

it('carries a changed environment through unchanged dependent IDs and refuses misbinding', () => {
  const changed = encode({ environments: [{ ...environment, cardIds: [] }] });
  const preview = previewLibraryImport(current, changed);
  expect(preview.map(row => row.status)).toEqual(['conflict', 'conflict', 'conflict']);
  expect(preview.map(row => row.dependency)).toEqual([undefined, environmentKey, deckKey]);
  const result = applyLibraryImport(current, changed, { ...copyAll, [environmentKey]: 'skip' });
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'import-parent-skipped' } });
  const copied = readLibrary(valueOf(applyLibraryImport(current, changed, copyAll)));
  expect(copied.problems).toEqual([]);
  expect(copied.routes[1].book.deck.deckId).toBe(copied.decks[1].draft.deckId);
  expect(copied.decks[1].warnings.environmentId).toBe(copied.environments[1].id);
  expect(copied.environments[1].cardIds).toEqual([]);
});

it('keeps fresh routes separate and reserves existing and incoming IDs before making copies', () => {
  const first = valueOf(applyLibraryImport(current, incoming, copyAll));
  const fresh = { ...route, id: 'route:copy-2' };
  const batch = encode({ routes: [fresh, { ...route, title: '変更' }] });
  const result = valueOf(applyLibraryImport(first, batch, { [routeKey]: 'copy' }));
  const loaded = readLibrary(result);
  expect(loaded.problems).toEqual([]);
  expect(new Set(loaded.routes.map(row => row.id)).size).toBe(4);
  expect(loaded.routes.find(row => row.id === fresh.id)?.title).toBe(fresh.title);
  expect(loaded.routes.some(row => row.title === '変更')).toBe(true);
  for (const [key, raw] of Object.entries(first)) expect(result[key]).toBe(raw);
});

it('rewrites references on new routes and skips them when their conflicting deck is skipped', () => {
  const fresh = { ...route, id: 'fresh' };
  const batch = encode({ routes: [fresh], decks: [{ ...header, name: '変更' }] });
  const copied = readLibrary(valueOf(applyLibraryImport(current, batch, { [deckKey]: 'copy' })));
  expect(copied.problems).toEqual([]);
  expect(copied.routes.find(row => row.id === fresh.id)?.book.deck.deckId)
    .toBe(copied.decks.find(row => row.name === '変更')?.draft.deckId);
  expect(valueOf(applyLibraryImport(current, batch, { [deckKey]: 'skip' }))).toEqual(current);
});

it('keeps other local deck versions when every incoming ID already matches', () => {
  const other = encode({ deckVersions: [{ ...deck, revision: '2' }] });
  const preview = previewLibraryImport(other, current);
  expect(preview.map(row => row.status)).toEqual(['present', 'present', 'present']);
  expect(valueOf(applyLibraryImport(other, current))).toEqual(other);
});

it('copies healthy routes and preserves an unreadable unused deck version under the new deck', () => {
  const versionKey = recordKey('deckVersion', deck.deckId, '2');
  const backup = encode({ deckVersions: [{ ...deck, revision: '2' }] });
  const raw = '  ' + backup[versionKey].slice(0, -1);
  const damaged = { ...backup, [versionKey]: raw };
  expect(previewLibraryImport(current, damaged).map(row => row.status))
    .toEqual(['present', 'conflict', 'conflict']);
  const merged = valueOf(applyLibraryImport(current, damaged, copyAll));
  checkUnchanged(merged);
  expect(merged[versionKey]).toBeUndefined();
  const loaded = readLibrary(merged);
  const copy = loaded.routes.find(row => row.id !== route.id)!;
  const deckId = loaded.decks.find(row => row.draft.deckId !== deck.deckId)!.draft.deckId;
  const copiedKey = recordKey('deckVersion', deckId, '2');
  expect(loaded.problems.map(problem => problem.path.slice(0, 2))).toEqual([['records', copiedKey]]);
  expect(copy.book.deck).toEqual({ ...deck, deckId });
  expect(valueOf(openBookBranch(copy.book, BASELINE_BRANCH_ID, copy.catalog, getCard))
    .session.nodes).toHaveLength(1);
  const exported = valueOf(exportLibrary(valueOf(encodeLibrary(loaded)), {
    appVersion: '1', exportedAt: '2026-12-13T00:00:00Z',
  }));
  expect(valueOf(parseLibraryExport(exported)).records[copiedKey]).toBe(raw);
});

it('keeps a mismatched deck version unreadable across copy IDs and repeated saves', () => {
  const versionKey = recordKey('deckVersion', deck.deckId, deck.revision);
  const version = JSON.parse(incoming[versionKey]);
  version.value.deckId = `${deck.deckId}:copy-1`;
  const raw = '  ' + JSON.stringify(version, null, 2) + '\n';
  const damaged = { ...incoming, [versionKey]: raw };
  expect(readLibrary(damaged).problems.map(issue => issue.code))
    .toEqual(['record-id-mismatch', 'version-unavailable']);
  let records = current;
  for (const count of [1, 2]) {
    const merged = valueOf(applyLibraryImport(records, damaged, copyAll));
    const loaded = readLibrary(merged);
    expect(loaded.routes.map(row => row.id)).toEqual([route.id]);
    expect(loaded.problems.filter(issue => issue.code === 'record-id-mismatch')).toHaveLength(count);
    expect(loaded.problems.filter(issue => issue.code === 'version-unavailable')).toHaveLength(count);
    records = valueOf(encodeLibrary(loaded));
    expect(Object.values(records).filter(value => value === raw)).toHaveLength(count);
    expect(readLibrary(records).problems).toEqual(loaded.problems);
  }
});

it('refuses to rewrite a damaged header and keeps unrelated records when it is skipped', () => {
  const unrelated = { ...environment, id: 'new' };
  const damaged = {
    ...encode({ environments: [environment, unrelated] }), [routeKey]: '{',
  };
  const invalid = applyLibraryImport(current, damaged, { [routeKey]: 'copy' });
  expect(invalid).toMatchObject({
    ok: false, diagnostic: { code: 'import-copy-invalid', path: ['records', routeKey] },
  });
  const skipped = valueOf(applyLibraryImport(current, damaged, { [routeKey]: 'skip' }));
  checkUnchanged(skipped);
  expect(readLibrary(skipped).environments).toContainEqual(unrelated);
});
