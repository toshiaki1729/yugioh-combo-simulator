import { branchKey, type Catalog, type DecodeResult } from '../core';
import { replayBookRevision } from './bookEditor';
import { findBlockedAction } from './bookHistory';
import { recordLandingFacts } from './landingRecord';
import { projectSessionLanding } from './routeArchive';
import { refuseDamagedRoute, type BookRevision, type RouteBook } from './routeBook';

// 復元と同時に注記を変えても、復元元や同じ先端の別の枝には反映しない。
function followsRestore(row: BookRevision, added: Map<string, BookRevision>) {
  let current: BookRevision | undefined = row;
  const visited = new Set<string>();
  while (current?.change.kind === 'revision') {
    const { id, previousRevision } = current.branch;
    if (!previousRevision || visited.has(previousRevision)) return false;
    visited.add(previousRevision);
    current = added.get(branchKey({ id, revision: previousRevision }));
  }
  return current?.change.kind === 'restore' && current.branch.tip === row.branch.tip;
}

/** 初手を切り替えた後の復元は、保存する前に固定した構築版と定義で再生する。 */
export function finalizeBookRestores(previous: RouteBook, book: RouteBook, catalog: Catalog):
  DecodeResult<RouteBook> {
  const refusal = refuseDamagedRoute(previous) ?? refuseDamagedRoute(book);
  if (refusal) return refusal;
  const added = new Map(Object.entries(book.revisions)
    .filter(([key]) => !Object.hasOwn(previous.revisions, key)));
  if (![...added.values()].some(row => row.change.kind === 'restore')) {
    return { ok: true, value: book };
  }
  const revisions = { ...book.revisions };
  for (const [key, row] of added) {
    if (!followsRestore(row, added)) continue;
    const { branch, landing, actions } = row;
    const blocked = findBlockedAction(book, row);
    const played = replayBookRevision(book, branch, catalog, () => undefined, undefined,
      actions[blocked]?.[0]);
    if (!played.ok) return played;
    if (blocked >= 0 || !branch.tip || !landing) continue;

    // 着地点を記録し直すと比較元も変わるため、復元した注記と比較先はそのまま残す。
    const session = played.value;
    const path = session.nodes.map(node => node.executable);
    const replay = { branch: { ...branch, tip: branch.tip }, state: session.state, path };
    const { cards } = projectSessionLanding(session, replay, landing.baseline ?? replay.branch,
      landing.viewer);
    const refreshed = { ...landing, cards };
    const landingFacts = recordLandingFacts(book.goals, refreshed, session.state, book.opening,
      session.catalog, path);
    revisions[key] = { ...row, landing: refreshed, landingFacts };
  }
  return { ok: true, value: { ...book, revisions } };
}
