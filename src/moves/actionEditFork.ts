import { branchKey, type ForkPoint, type HistoryNode, type NodeId } from '../core';
import type { ActionCorrespondence } from './actionCorrespondence';
import type { ActionEdit } from './actionEdit';
import { getTriggerPermutation, matchesDecisionAction } from './decisionAction';
import type { BookRevision } from './routeBook';

function findActionNode(records: readonly HistoryNode[]) {
  return records.find(({ executable: { lifecycle } }) =>
    lifecycle.kind !== 'pass' && lifecycle.kind !== 'closeChain')?.executable;
}

/** 共有部分の参照を移し、分岐先の最初の操作を差し替えたり挿入したりしたらそこを指す。 */
export function reviseFork(point: ForkPoint | null, ids: Map<NodeId, NodeId>,
  mapping: ActionCorrespondence, edit: ActionEdit, submitted: HistoryNode[]): ForkPoint | null {
  if (!point) return null;
  const source = point.kind === 'choice' && point.alternativeNodeId
    ? mapping.sources.get(point.alternativeNodeId) ?? point.nodeId : point.nodeId;
  const nodeId = ids.get(source) ?? source;
  if (point.kind === 'window') return { ...point, nodeId,
    windowId: mapping.windows.get(point.windowId)?.id ?? point.windowId };
  if (point.kind === 'decision') {
    const originNodeId = ids.get(point.originNodeId) ?? point.originNodeId;
    if (!edit.target.includes(point.nodeId)) return { ...point, nodeId, originNodeId };
    const changed = findActionNode(submitted);
    if (edit.kind === 'replace' && point.decision === 'triggerOrder' && changed) {
      const original = findActionNode(edit.target.map(id => edit.book.nodes[id]));
      const before = edit.book.nodes[point.nodeId].executable.lifecycle;
      const tip = submitted.at(-1)!.executable;
      const after = tip.lifecycle;
      const sharesAction = originNodeId !== point.originNodeId
        || (original && matchesDecisionAction(original, changed));
      if (sharesAction
        && 'triggerOrder' in before && before.triggerOrder
        && 'triggerOrder' in after && after.triggerOrder
        && getTriggerPermutation(before.triggerOrder, after.triggerOrder)) {
        return { ...point, nodeId: tip.id, originNodeId };
      }
    }
    return { ...point, decision: 'action', nodeId: changed?.id ?? nodeId, originNodeId };
  }
  const alternative = point.alternativeNodeId;
  return { ...point, nodeId, ...(alternative && {
    alternativeNodeId: ids.get(alternative) ?? alternative }) };
}

/** 挿入する操作と、元の操作のうち共有する部分と枝ごとに残す部分。 */
export type GroupPlan = { before: NodeId[]; added: NodeId[]; after: readonly NodeId[] };

/** 分岐元を失う枝は旧版に残し、応答した枝では応答先までを共有する。 */
export function checkForkAnchors(edit: ActionEdit, value: BookRevision, group: GroupPlan,
  mapping: ActionCorrespondence): GroupPlan | 'retain' {
  if (edit.kind === 'insertBefore') return group;
  const path = new Set(value.actions.flat());
  let ancestor: BookRevision | undefined = value;
  while (ancestor) {
    const fork: ForkPoint | null = ancestor.branch.fork;
    ancestor = ancestor.parent ? edit.book.revisions[branchKey(ancestor.parent)] : undefined;
    if (!fork || fork.kind === 'decision') continue;
    const local = fork.kind === 'choice' ? fork.alternativeNodeId ?? fork.nodeId : fork.nodeId;
    if (!path.has(local)) continue;
    const origin = edit.target.includes(local) ? local : fork.nodeId;
    if (!edit.target.includes(origin)) continue;
    const match = mapping.matches.get(origin);
    if (!match) return 'retain';
    if (fork.kind === 'choice') {
      if (!match.clauses.some(row => (!fork.clauseKey || row.clauseKey === fork.clauseKey)
        && row.choices.some(choice => choice.choiceKey === fork.choiceKey))) return 'retain';
    } else {
      const end = group.added.indexOf(match.id);
      if (end < 0 || !mapping.windows.has(fork.windowId)) return 'retain';
      group = { ...group, added: group.added.slice(0, end + 1) };
    }
  }
  return group;
}
