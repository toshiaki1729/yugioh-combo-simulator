import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import {
  encodeLibrary, exportLibrary, importLibraryRecords, parseLibraryExport, previewLibraryImport,
  readLibrary, rejudgeSavedRevision, viewSavedRevision, type LibraryExport, type LibraryRecords,
} from '../../src/library';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import {
  assembleCurrentCatalog, FROZEN_EXPORT_PATH, listBranches, STAND_IN_DAMAGED_KEY, writeStandInExport,
} from './frozenExport';

// 公開した版の書き出しに置き換えたら、ここの期待値を、そのファイルを独立に確かめた値に直す。
// リリースの基準を記録するまでは、読み方や判定を変えたタスクが、理由を添えて期待値を直す。
const EXPECTED = {
  problemKeys: [STAND_IN_DAMAGED_KEY],
  routes: [{ title: 'メディウスの展開', branches: 4, landings: 4 }],
  decks: 1,
  environments: 1,
  // 代用のファイルは、試験用のカタログ（神芸学徒 グラフレアの①は版 3）で記録している。
  // 今の定義（版 8）では、その 2 手の判定が変わり、手動で処理した 1 手を自動で確かめられる。
  rejudgments: {
    'メディウスの展開 / branch:baseline': {
      blockedAt: null, changed: ['node:move-49', 'node:move-54'], wordingOnly: [],
      awaitingRecheck: [], manual: [['node:move-54', 'now-verifiable']], cardChanges: [],
    },
    'メディウスの展開 / branch:move-106': unchanged(),
    'メディウスの展開 / branch:move-116': unchanged(),
    'メディウスの展開 / branch:move-126': {
      blockedAt: null, changed: [], wordingOnly: ['node:move-140'], awaitingRecheck: [],
      manual: [['node:move-141', 'not-verifiable']], cardChanges: [],
    },
  },
};

function unchanged() {
  return { blockedAt: null, changed: [], wordingOnly: [], awaitingRecheck: [], manual: [],
    cardChanges: [] };
}

// 代用のファイルを作り直すときだけ使う（例: WRITE_STAND_IN_EXPORT=1 npx vitest run frozenExport）。
if (process.env.WRITE_STAND_IN_EXPORT === '1') writeStandInExport();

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
  expect(saved.version).toBe('1');
  const { exportedAt, appVersion } = saved;
  expect(valueOf(exportLibrary(saved.records, { exportedAt, appVersion }))).toBe(text);
});

it('lists only the expected unreadable records and locks no route', () => {
  const library = readLibrary(imported);
  const keys = library.problems.map(problem => problem.path[1]);
  expect([...new Set(keys)].sort()).toEqual([...EXPECTED.problemKeys].sort());
  expect(library.decks).toHaveLength(EXPECTED.decks);
  expect(library.environments).toHaveLength(EXPECTED.environments);
  expect(library.routes.map(route => route.recovery)).toEqual(library.routes.map(() => undefined));
});

it('re-exports every record byte for byte, including the undecoded ones', () => {
  const library = readLibrary(imported);
  const encoded = valueOf(encodeLibrary(library));
  for (const key of EXPECTED.problemKeys) expect(encoded[key]).toBe(saved.records[key]);
  expect(encoded).toEqual(saved.records);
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
  expect(valueOf(encodeLibrary(library))).toEqual(saved.records);
});
