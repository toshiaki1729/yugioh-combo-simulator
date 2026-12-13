import type { HistoricalView, HistoryNode } from '../history/history';
import type { NodeId } from '../identifiers';
import { readRecordedPath } from '../manual/manualLabels';
import { collectPathConditions } from '../route/projectLanding';
import { findForkIndex } from '../route/replayBranch';
import type { Branch, Landing } from '../route/route';
import { selectLanding } from '../route/archivedLanding';
import { failRoute } from '../route/routeMessages';
import { branchKey } from './decodeIndex';

/** 複数の枝で共有する盤面に、経路そのものに属する未確認条件だけを残す。 */
export function shareBoard(landing: Landing, conditions: readonly string[]) {
  const { goal, stopReason, parent, ...board } = landing;
  const unresolved = conditions.filter(note => landing.unresolved.includes(note));
  return { ...board, criticalWindows: [], interruptionDetails: [], unresolved };
}

// 旧形式の注記は、同じ視点の元の着地点にだけ引き継ぐ。
function restoreAnnotations(view: HistoricalView, landing: Landing, members: Branch[],
  conditions: readonly string[], annotations: Map<string, Branch>) {
  const candidates = members.filter(branch =>
    selectLanding(view, branch.landingViewer) === landing);
  const baseline = landing.baseline;
  const owner = candidates.find(branch => baseline?.tip === branch.tip
    && branchKey(branch) === branchKey(baseline)) ?? candidates[0];
  if (!owner) return;
  const { goal, stopReason } = landing;
  const notes = owner.notes ?? { interruptionDetails: landing.interruptionDetails,
    unresolved: landing.unresolved.filter(note => !conditions.includes(note)),
    ...(stopReason !== undefined && { stopReason }) };
  if (!owner.notes || (!owner.goal && goal)) annotations.set(branchKey(owner),
    { ...owner, notes, ...(goal && !owner.goal && { goal }) });
}

/** 着地点の盤面は先端と視点ごと、注記は枝の版ごとに保存する。 */
export function archiveSharedLandings(nodes: Map<NodeId, HistoryNode>, branches: Branch[],
  indexed?: readonly Pick<Branch, 'id' | 'revision'>[]) {
  const existing = new Set(indexed?.map(branchKey));
  const tips = new Map<NodeId, Branch[]>();
  for (const branch of branches) {
    const members = tips.get(branch.tip) ?? [];
    members.push(branch);
    tips.set(branch.tip, members);
  }
  const annotations = new Map<string, Branch>();
  for (const [id, members] of tips) {
    const record = nodes.get(id)!;
    const { landing, alternateLanding, landingBranches } = record.historical;
    if (!landing) continue;
    const path = readRecordedPath(nodes, record.executable);
    if (!path.ok) return path;
    const windows = new Set(path.value.flatMap(node =>
      'opens' in node.lifecycle ? [node.lifecycle.opens.id] : []));
    // 完成した索引を作り直す場合、記録済みの枝の着地点を別の枝にも配らない。
    const owners = landingBranches && new Map(landingBranches.map(ref => [branchKey(ref), ref]));
    const eligible = members.filter(branch =>
      (!owners || !existing.has(branchKey(branch)) || owners.has(branchKey(branch))) &&
      (!branch.fork || findForkIndex(path.value, branch.fork) >= 0)
      && branch.criticalWindows.every(key => windows.has(key)));
    // 旧版に元から欠けていた視点は復元できない。読み取り時の診断を残して訂正を続ける。
    const missing = eligible.find(branch => !selectLanding(record.historical, branch.landingViewer)
      && !landingBranches?.some(ref => branchKey(ref) === branchKey(branch)));
    if (missing) {
      return failRoute('landing-projection-missing',
        ['branches', branches.indexOf(missing), 'landingViewer'], id);
    }
    if (members.length === 1 && !landingBranches) continue;
    const conditions = collectPathConditions(path.value);
    const shared = shareBoard(landing, conditions);
    if (!landingBranches) {
      restoreAnnotations(record.historical, landing, eligible, conditions, annotations);
      if (alternateLanding) {
        restoreAnnotations(record.historical, alternateLanding, eligible, conditions, annotations);
      }
    }
    nodes.set(id, { ...record, historical: { ...record.historical, landing: shared,
      ...(alternateLanding && { alternateLanding: shareBoard(alternateLanding, conditions) }),
      landingBranches: eligible.map(ref =>
        owners?.get(branchKey(ref)) ?? { id: ref.id, revision: ref.revision }) } });
  }
  const value = branches.map(branch => annotations.get(branchKey(branch)) ?? branch);
  return { ok: true, value } as const;
}
