import {
  collectPathConditions, createRouteArchive, getArchivedLanding, matchesRecord, shareLandingBoard,
  type Branch, type HistoryNode, type Landing, type RouteArchive,
} from '../core';
import type { RouteSession } from './routeSession';

/** 同じ視点の共有盤面と異なる使用指定・比較元だけを、枝の版に結び付けて保存する。 */
export function getLandingReference(branch: Branch, view: Landing, board: Landing) {
  const { id, revision } = branch;
  const hasOtherBaseline = view.baseline && !matchesRecord(view.baseline, board.baseline);
  const uses = new Map(board.cards.map(card => [card.instanceId, card.use]));
  const handUse = view.cards.flatMap(({ instanceId, use }) =>
    use === undefined ? [] : [{ instanceId, use }]);
  const hasDifferentUse = handUse.some(row => row.use !== uses.get(row.instanceId));
  return { id, revision, ...(hasOtherBaseline && { baseline: view.baseline }),
    ...(hasDifferentUse && { handUse }) };
}

// 旧形式は先端に注記を持つ。初めて先端を共有するときだけ、元の枝へ移す。
function shareForkTip(session: RouteSession, original: HistoryNode, fork: Branch,
  branches: Branch[]) {
  const old = original.historical;
  const current = session.nodes.at(-1)!.historical;
  const landing = old.landing ?? current.landing;
  if (!landing) return original;
  const conditions = collectPathConditions(session.nodes.map(node => node.executable));
  const members: NonNullable<typeof old.landingBranches>[number][] = [];
  let alternate = old.alternateLanding;
  for (const [index, branch] of branches.entries()) {
    if (branch.tip !== fork.tip) continue;
    const view = branch === fork ? current.landing : getArchivedLanding(old, branch);
    if (!view) continue;
    let board = landing;
    if ((view.viewer ?? 'self') !== (landing.viewer ?? 'self')) {
      alternate ??= view;
      board = alternate;
    }
    members.push(getLandingReference(branch, view, board));
    if (branch !== fork && old.landingBranches) continue;
    const notes = branch.notes ?? { interruptionDetails: view.interruptionDetails,
      unresolved: view.unresolved,
      ...(view.stopReason !== undefined && { stopReason: view.stopReason }) };
    branches[index] = { ...branch, notes, ...(view.goal && !branch.goal && { goal: view.goal }),
      ...(branch === fork && view.viewer && { landingViewer: view.viewer }) };
  }
  const labels = [...new Set([...old.labels, ...current.labels])];
  return { ...original, historical: { ...old, labels,
    landing: shareLandingBoard(landing, conditions), landingBranches: members,
    ...(alternate && { alternateLanding: shareLandingBoard(alternate, conditions) }) } };
}

/** コアで経路の索引を作り、既存の枝が実際に記録した着地点だけを引き継ぐ。 */
export function createForkArchive(session: RouteSession, archive: RouteArchive, fork: Branch) {
  const saved = new Map(archive.nodes.map(record => [record.executable.id, record]));
  const additions = session.nodes.filter(record => !saved.has(record.executable.id));
  const branches = [...archive.branches, fork];
  const baseline = branches.find(branch => branch.id === archive.index.baseline.id
    && branch.revision === archive.index.baseline.revision)!;
  // 保存済みの共有範囲は確定している。索引を作るときに同じ先端の全枝へ広げない。
  const entries = archive.nodes.map(record => {
    if (!record.historical.landing) return record;
    const { landing, alternateLanding, landingBranches, ...historical } = record.historical;
    return { ...record, historical };
  });
  const built = createRouteArchive(baseline, { ...archive, nodes: [...entries, ...additions],
    evidence: session.catalog.evidence }, branches.filter(branch => branch !== baseline));
  if (!built.ok) return built;
  const original = saved.get(fork.tip);
  if (original) {
    const shared = archive.branches.some(branch => branch.tip === fork.tip);
    saved.set(fork.tip, shared ? shareForkTip(session, original, fork, branches)
      : session.nodes.at(-1)!);
  }
  const nodes = built.value.nodes.map(record => saved.get(record.executable.id) ?? record);
  return { ok: true, value: { ...built.value, nodes, branches } } as const;
}
