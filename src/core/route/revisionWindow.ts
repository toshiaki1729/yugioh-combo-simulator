import { matchesWindow } from '../history/advanceLifecycle';
import type { ResponseWindow } from '../history/chain';
import type { ExecutableNode, LifecyclePoint } from '../history/history';
import type { NodeId, WindowId } from '../identifiers';

/** 同じ手順が同じ種類・同じ応答先の機会を開き直した場合だけ、参照を新版に移す。 */
export function getWindowRename(original: ExecutableNode, replacement: ExecutableNode) {
  if (!('opens' in original.lifecycle) || !('opens' in replacement.lifecycle)) return;
  const before = original.lifecycle.opens, after = replacement.lifecycle.opens;
  if (before.id !== after.id && matchesWindow({ ...before, id: after.id }, after)) {
    return { opener: original.id, before, id: after.id };
  }
}

/** 応答先の変更はその機会を消費するパスと発動だけに適用する。 */
export function reviseLifecycle(point: LifecyclePoint, revised: (id: NodeId) => NodeId,
  rename?: { before: ResponseWindow; id: WindowId }): LifecyclePoint {
  if (point.kind === 'pass' && rename && matchesWindow(point.window, rename.before)) {
    return { ...point, window: { ...point.window, id: rename.id } };
  }
  if (point.kind !== 'activate') return point;
  const response = point.respondsTo;
  return { ...point, link: { ...point.link, committedAt: revised(point.link.committedAt) },
    ...(response && rename && matchesWindow(response, rename.before)
      && { respondsTo: { ...response, id: rename.id } }) };
}
