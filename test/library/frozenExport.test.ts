import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import type { BranchId } from '../../src/core';
import {
  encodeLibrary, exportLibrary, importLibraryRecords, parseLibraryExport, previewLibraryImport,
  readLibrary, recordKey, rejudgeSavedRevision, viewSavedRevision, type LibraryExport,
  type LibraryRecords, type LibraryRoute,
} from '../../src/library';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { assembleCurrentCatalog, FROZEN_EXPORT_PATH, listBranches } from './frozenExport';

const ROUTE = 'ルート 1';
const UNKNOWN = '不明なカード';
const SHERATAN = 'セイクリッド・シェラタン';

// 公開した版（754c662）の書き出しを、ファイルとは独立に確かめた値。
// リリースの基準を記録するまでは、読み方や判定を変えたタスクが、理由を添えて期待値を直す。
const EXPECTED = {
  version: '1',
  recordKinds: { deck: 1, deckVersion: 1, route: 1, card: 25, branch: 1, node: 5 },
  problemKeys: [] as string[],
  decks: [{ name: 'デッキ', format: 'MD', registration: 'partial', partialMainSize: 40,
    main: [{ konamiId: 9807, copies: 3 }], extra: [], side: [] }],
  environments: 0,
  routes: [{ title: ROUTE, branches: 1, landings: 1 }],
  // 初手はシェラタンと不明なカード 4 枚。通常召喚し、①でデッキからシェラタンを手札に加える。
  branches: {
    [`${ROUTE} / branch:baseline`]: {
      name: '無誘発ルート',
      moves: [
        [['node:move-1', 'セイクリッド・シェラタンを通常召喚しました。']],
        [['node:move-3', 'セイクリッド・シェラタンの①の効果を発動しました。']],
        [['node:move-7', '両者とも応答しませんでした。'],
          ['node:move-8', 'セイクリッド・シェラタンを手札に加えました。'],
          ['node:move-9', 'チェーンの処理が終わりました。']],
      ],
      landingAt: 'node:move-9',
      landing: { monster: [SHERATAN], hand: [UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, SHERATAN] },
    },
  },
  // 公開した版と同じ定義で判定し直すので、違いも文言だけの違いも出ない。
  rejudgments: { [`${ROUTE} / branch:baseline`]: unchanged() },
};

// ファイルには読み取れない記録が無いので、どこからも参照されない壊れた記録を足して確かめる。
const DAMAGED_KEY = recordKey('environment', 'damaged');
const DAMAGED_BYTES = ' {"name":"読み取れない環境",\r\n "cardIds": [';

function unchanged() {
  return { blockedAt: null, changed: [], wordingOnly: [], awaitingRecheck: [], manual: [],
    cardChanges: [] };
}

function countRecordKinds(records: LibraryRecords) {
  const counts: Record<string, number> = {};
  for (const key of Object.keys(records)) {
    const kind = (JSON.parse(key) as string[])[0];
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}

// 読み取った記録は、書き直すとキーの順が変わることがあるので、値として比べる。
function parseRecords(records: LibraryRecords) {
  return Object.fromEntries(Object.entries(records)
    .map(([key, bytes]) => [key, JSON.parse(bytes) as unknown]));
}

function summarizeBranch(route: LibraryRoute, id: BranchId) {
  const view = valueOf(viewSavedRevision(route, id));
  const moves = view.actions.map(group => group.map(action => {
    const value = valueOf(action);
    return [value.nodeId, value.summary];
  }));
  const landingAt = view.actions.flat().map(valueOf).find(value => value.landing)?.nodeId;
  const landing: Record<string, string[]> = {};
  for (const card of view.landing?.cards ?? []) {
    (landing[card.location.zone] ??= []).push(card.displayName);
  }
  return { name: view.name, moves, landingAt, landing };
}

let text: string;
let saved: LibraryExport;
// 画面の「ファイルから読み込む」と同じく、空のライブラリに読み込んだ記録。
let imported: LibraryRecords;

beforeAll(() => {
  text = readFileSync(FROZEN_EXPORT_PATH, 'utf8');
  saved = valueOf(parseLibraryExport(text));
  imported = valueOf(importLibraryRecords({}, saved.records));
});

it('imports the file into an empty library as is, and adds nothing when imported again', () => {
  expect(imported).toEqual(saved.records);
  const again = previewLibraryImport(imported, saved.records);
  expect(again.map(row => row.status)).toEqual(again.map(() => 'present'));
  expect(valueOf(importLibraryRecords(imported, saved.records))).toEqual(imported);
});

it('reads the frozen version 1 export and writes the same file back', () => {
  expect(saved.version).toBe(EXPECTED.version);
  expect(countRecordKinds(saved.records)).toEqual(EXPECTED.recordKinds);
  const { exportedAt, appVersion } = saved;
  expect(valueOf(exportLibrary(saved.records, { exportedAt, appVersion }))).toBe(text);
});

it('lists only the expected unreadable records and locks no route', () => {
  const library = readLibrary(imported);
  const keys = library.problems.map(problem => problem.path[1]);
  expect([...new Set(keys)].sort()).toEqual([...EXPECTED.problemKeys].sort());
  expect(library.decks.map(({ name, draft }) => ({ name, format: draft.format,
    registration: draft.registration, partialMainSize: draft.partialMainSize,
    ...draft.entries }))).toEqual(EXPECTED.decks);
  expect(library.environments).toHaveLength(EXPECTED.environments);
  expect(library.routes.map(route => route.recovery)).toEqual(library.routes.map(() => undefined));
});

it('re-exports the undecoded record byte for byte and the others with the same values', () => {
  const records = valueOf(importLibraryRecords(imported, { [DAMAGED_KEY]: DAMAGED_BYTES }));
  const library = readLibrary(records);
  expect([...new Set(library.problems.map(problem => problem.path[1]))]).toEqual([DAMAGED_KEY]);
  expect(library.routes.map(route => route.recovery)).toEqual(library.routes.map(() => undefined));
  const encoded = valueOf(encodeLibrary(library));
  expect(encoded[DAMAGED_KEY]).toBe(DAMAGED_BYTES);
  const decoded = Object.entries(encoded).filter(([key]) => key !== DAMAGED_KEY);
  expect(parseRecords(Object.fromEntries(decoded))).toEqual(parseRecords(saved.records));
});

it('views every saved branch with its recorded moves and landings', () => {
  const library = readLibrary(imported);
  const summary = library.routes.map(route => {
    const views = listBranches(route).map(id => valueOf(viewSavedRevision(route, id)));
    for (const view of views) {
      expect(view.actions.flat().every(action => action.ok)).toBe(true);
    }
    const baseline = valueOf(viewSavedRevision(route, BASELINE_BRANCH_ID));
    expect(baseline.actions.length).toBeGreaterThan(0);
    return { title: route.title, branches: views.length,
      landings: views.filter(view => view.landing).length };
  });
  expect(summary).toEqual(EXPECTED.routes);
  const branches = Object.fromEntries(library.routes.flatMap(route => listBranches(route)
    .map(id => [`${route.title} / ${id}`, summarizeBranch(route, id)])));
  expect(branches).toEqual(EXPECTED.branches);
});

it('rejudges every saved branch with the current definitions without changing the record', () => {
  const authored = valueOf(loadAuthoredCatalog());
  const library = readLibrary(imported);
  const results: Record<string, unknown> = {};
  for (const route of library.routes) {
    const current = assembleCurrentCatalog(route, authored);
    for (const id of listBranches(route)) {
      const before = valueOf(viewSavedRevision(route, id));
      const report = valueOf(rejudgeSavedRevision(route, id, current));
      results[`${route.title} / ${id}`] = {
        blockedAt: report.blockedAt?.code ?? null,
        changed: report.changed.map(row => row.nodeId),
        wordingOnly: report.wordingOnly.map(row => row.nodeId),
        awaitingRecheck: report.awaitingRecheck.map(row => row.nodeId),
        manual: report.manual.map(row => [row.nodeId, row.status]),
        cardChanges: report.cardChanges,
      };
      expect(valueOf(viewSavedRevision(route, id))).toEqual(before);
    }
  }
  expect(results).toEqual(EXPECTED.rejudgments);
  expect(parseRecords(valueOf(encodeLibrary(library)))).toEqual(parseRecords(saved.records));
});
