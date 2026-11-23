import type { HistoricalView } from '../history/history';
import type { Branch, Landing } from './route';
import type { RouteArchive } from '../archive/archive';
import { DEFAULT_LANDING_VIEWER } from './route';

/** 視点を単独で記録していない旧版で再確認が止まった場合は、直前の着地点までたどる。 */
export function getLandingViewer(archive: RouteArchive, branch: Branch) {
  const visited = new Set<string>();
  let current: Branch | undefined = branch;
  while (current && !visited.has(current.revision)) {
    const { tip, landingViewer, previousRevision }: Branch = current;
    const view = archive.nodes.find(node => node.executable.id === tip)?.historical;
    const landing = view && getArchivedLanding(view, current);
    if (landing) return landing.viewer ?? DEFAULT_LANDING_VIEWER;
    if (landingViewer !== undefined || previousRevision === undefined) return landingViewer;
    visited.add(current.revision);
    current = archive.branches.find(entry => entry.id === branch.id
      && entry.revision === previousRevision);
  }
}

/** 共有した先端は保存時の盤面と該当する版の注記を合わせ、カードの再判定なしで開く。 */
export function getArchivedLanding(view: HistoricalView, branch: Branch): Landing | undefined {
  const { landing, landingBranches } = view;
  if (!landing || view.nodeId !== branch.tip) return;
  if (!landingBranches) return landing;
  const hasLanding = landingBranches.some(ref => ref.id === branch.id
    && ref.revision === branch.revision);
  if (!hasLanding) return;
  const notes = branch.notes;
  return { ...landing, criticalWindows: branch.criticalWindows,
    interruptionDetails: notes?.interruptionDetails ?? [],
    unresolved: [...new Set([...notes?.unresolved ?? [], ...landing.unresolved])],
    ...(notes?.stopReason !== undefined && { stopReason: notes.stopReason }),
    ...(branch.goal && { goal: branch.goal }) };
}
