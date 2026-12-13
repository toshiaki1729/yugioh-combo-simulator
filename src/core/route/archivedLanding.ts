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
    if (landingViewer !== undefined) return landingViewer;
    const view = archive.nodes.find(node => node.executable.id === tip)?.historical;
    const landing = view && getArchivedLanding(view, current);
    if (landing) return landing.viewer ?? DEFAULT_LANDING_VIEWER;
    if (previousRevision === undefined) return;
    visited.add(current.revision);
    current = archive.branches.find(entry => entry.id === branch.id
      && entry.revision === previousRevision);
  }
}

/** 視点を明示していない旧形式では、当時保存した側の盤面を使う。 */
export function selectLanding(view: HistoricalView, viewer: Branch['landingViewer']) {
  if (!viewer) return view.landing;
  return [view.landing, view.alternateLanding].find(landing =>
    landing && (landing.viewer ?? DEFAULT_LANDING_VIEWER) === viewer);
}

/** 共有した先端は保存時の盤面と該当する版の注記を合わせ、カードの再判定なしで開く。 */
export function getArchivedLanding(view: HistoricalView, branch: Branch): Landing | undefined {
  const { landingBranches } = view;
  const landing = selectLanding(view, branch.landingViewer);
  if (!landing || view.nodeId !== branch.tip) return;
  if (!landingBranches) return landing;
  const owner = landingBranches.find(ref => ref.id === branch.id
    && ref.revision === branch.revision);
  if (!owner) return;
  const notes = branch.notes;
  return { ...landing, criticalWindows: branch.criticalWindows,
    ...(owner.baseline && { baseline: owner.baseline }),
    ...(branch.landingParent && { parent: branch.landingParent }),
    interruptionDetails: notes?.interruptionDetails ?? [],
    unresolved: [...new Set([...notes?.unresolved ?? [], ...landing.unresolved])],
    ...(notes?.stopReason !== undefined && { stopReason: notes.stopReason }),
    ...(branch.goal && { goal: branch.goal }) };
}
