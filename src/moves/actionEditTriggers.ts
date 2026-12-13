import { matchesRecord, reviseNode, type ExecutableNode, type NodeId } from '../core';
import type { ActionCorrespondence } from './actionCorrespondence';
import type { ActionEdit } from './actionEdit';
import { actionEditMessages } from './actionEditMessages';
import { getTriggerPermutation } from './decisionAction';

/** 訂正で召喚先が変わったとき、その召喚で誘発した発動元も同じ場所に移す。 */
export function rebindTriggerSource(node: ExecutableNode, edit: ActionEdit,
  mapping: ActionCorrespondence) {
  const point = node.lifecycle;
  if (point.kind !== 'activate' || !point.respondsTo) return node;
  const origin = edit.target.at(-1)!;
  const after = mapping.matches.get(origin)?.lifecycle;
  if (!after || !('triggerOrder' in after) || !after.triggerOrder) return node;
  const { source, effect } = point.link;
  const next = after.triggerOrder.find(trigger => trigger.source.instanceId === source.instanceId
    && matchesRecord(trigger.effect, effect));
  if (!next) return node;
  const recorded = [origin, ...mapping.merged.keys()].some(id => {
    const before = edit.book.nodes[id].executable.lifecycle;
    return 'triggerOrder' in before && before.triggerOrder?.some(trigger =>
      matchesRecord(trigger, { source, effect }));
  });
  if (!recorded) return node;
  return { ...node, lifecycle: { ...point, link: { ...point.link, source: next.source } } };
}

function keepTriggerOrder(original: ExecutableNode, next: ExecutableNode) {
  const before = original.lifecycle;
  const local = reviseNode(next, new Map([[next.id, original.id]]), next.parentId, undefined);
  const after = local.lifecycle;
  if (!('triggerOrder' in before && before.triggerOrder
    && 'triggerOrder' in after && after.triggerOrder && before.kind === after.kind)) return;
  const triggers = after.triggerOrder;
  const order = getTriggerPermutation(triggers, before.triggerOrder);
  if (!order) return;
  // 誘発元の場所は訂正後のものを使い、枝から応答する窓の識別子は保つ。
  const lifecycle = { ...after, triggerOrder: order.map(i => triggers[i]) };
  lifecycle.opens = { ...after.opens, id: before.opens.id };
  return { ...local, revisionOf: original.revisionOf ?? original.id, lifecycle };
}

/** 誘発順は手順の一部なので、分岐元の訂正を同じ手順の別の発動順にも渡す。 */
export function mapTriggerOrders(edit: ActionEdit, mapping: ActionCorrespondence) {
  const { book, target } = edit;
  const origin = target.at(-1)!;
  const orders = new Set<NodeId>();
  const point = book.nodes[origin].executable.lifecycle;
  if (!('triggerOrder' in point) || !point.triggerOrder?.length) {
    return { ok: true, orders } as const;
  }
  // 同じ操作の訂正は発動順のどちら側からでも共有する。挿入や別の操作への
  // 置き換えを分岐先で行う場合は、分岐元の操作を残す。
  const variants = new Map<NodeId, NodeId[]>();
  function connect(from: NodeId, to: NodeId) {
    const adjacent = variants.get(from) ?? [];
    adjacent.push(to);
    variants.set(from, adjacent);
  }
  for (const { branch } of Object.values(book.revisions)) {
    const fork = branch.fork;
    if (fork?.kind !== 'decision' || fork.decision !== 'triggerOrder') continue;
    connect(fork.originNodeId, fork.nodeId);
    if (mapping.matches.has(origin)) connect(fork.nodeId, fork.originNodeId);
  }
  const shared = new Set<NodeId>([origin]);
  for (const id of shared) variants.get(id)?.forEach(other => shared.add(other));
  for (const { actions, branch } of Object.values(book.revisions)) {
    if (book.heads[branch.id] !== branch.revision) continue;
    const id = actions.find(group => shared.has(group.at(-1)!))?.at(-1);
    if (!id || id === origin || orders.has(id)) continue;
    orders.add(id);
    if (edit.kind === 'insertBefore') continue;
    const next = mapping.matches.get(origin);
    const merged = next && keepTriggerOrder(book.nodes[id].executable, next);
    if (!merged) return { ok: false, diagnostic: { code: 'edit-fork-lost',
      path: ['fork'], reason: actionEditMessages['edit-fork-lost'] } } as const;
    mapping.merged.set(id, merged);
  }
  return { ok: true, orders } as const;
}
