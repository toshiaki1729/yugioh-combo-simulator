import type { HistoryNode } from '../history/history';
import type { NodeId } from '../identifiers';
import { readRecordedPath } from '../manual/manualLabels';
import { collectPathConditions } from '../route/projectLanding';
import { findForkIndex } from '../route/replayBranch';
import type { Branch } from '../route/route';
import { branchKey } from './decodeIndex';

/** 着地点の盤面は先端ごと、注記は枝の版ごとに保存する。後で追加した枝も同じ先端を参照できる。 */
export function archiveSharedLandings(nodes: Map<NodeId, HistoryNode>, branches: Branch[]) {
  const tips = new Map<NodeId, Branch[]>();
  for (const branch of branches) {
    const members = tips.get(branch.tip) ?? [];
    members.push(branch);
    tips.set(branch.tip, members);
  }
  const annotations = new Map<string, Branch>();
  for (const [id, members] of tips) {
    const record = nodes.get(id)!;
    const { landing, landingBranches } = record.historical;
    if (!landing || (members.length === 1 && !landingBranches)) continue;
    const path = readRecordedPath(nodes, record.executable);
    if (!path.ok) return path;
    const windows = new Set(path.value.flatMap(node =>
      'opens' in node.lifecycle ? [node.lifecycle.opens.id] : []));
    const eligible = members.filter(branch =>
      (!branch.fork || findForkIndex(path.value, branch.fork) >= 0)
      && branch.criticalWindows.every(key => windows.has(key)));
    let shared = landing;
    if (!landingBranches) {
      const { goal, stopReason, ...board } = landing;
      const unresolved = collectPathConditions(path.value)
        .filter(note => landing.unresolved.includes(note));
      shared = { ...board, criticalWindows: [], interruptionDetails: [], unresolved };
      // 旧形式の注記は元の着地点に残し、追加した枝には引き継がない。
      const baseline = landing.baseline;
      const owner = members.find(branch => baseline?.tip === id
        && branchKey(branch) === branchKey(baseline)) ?? members[0];
      const notes = owner.notes ?? { interruptionDetails: landing.interruptionDetails,
        unresolved: landing.unresolved.filter(note => !unresolved.includes(note)),
        ...(stopReason !== undefined && { stopReason }) };
      if (!owner.notes || (!owner.goal && goal)) annotations.set(branchKey(owner),
        { ...owner, notes, ...(goal && !owner.goal && { goal }) });
    }
    nodes.set(id, { ...record, historical: { ...record.historical, landing: shared,
      landingBranches: eligible.map(({ id, revision }) => ({ id, revision })) } });
  }
  const value = branches.map(branch => annotations.get(branchKey(branch)) ?? branch);
  return { ok: true, value } as const;
}
