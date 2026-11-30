import type { ExecutableNode, HistoryNode } from '../history/history';
import type { NodeId } from '../identifiers';
import type { ProcessingMode } from './manual';
import { routeMessages } from '../route/routeMessages';
import { fail } from '../decoding/messages';

const labels = { 'manual-step': '手動処理', 'manual-landing': '手動処理を含む' } as const;

/** 一つの手動処理を発動と解決に分けて記録しても、確定した手順は一度だけ示す。 */
export function collectManualNodeIds(path: readonly ExecutableNode[]) {
  return [...new Set(path.flatMap(({ processing }) =>
    processing.mode === 'manual' ? [processing.committedAt] : []))];
}

/** 手順一覧と着地点の表示に使うラベルを、確定時の記録から選ぶ。 */
export function getProcessingLabels(processing: ProcessingMode, manualNodeIds: readonly NodeId[]) {
  const result: string[] = [];
  if (processing.mode === 'manual') result.push(labels['manual-step']);
  if (manualNodeIds.length) result.push(labels['manual-landing']);
  return result;
}

/** 手順自身の仮定は、先端の着地点を付け外ししても手順の表示に残す。 */
export function getMoveLabels(node: ExecutableNode, manualNodeIds: readonly NodeId[] = []) {
  const assumptions = node.premises.flatMap(premise => premise.kind === 'assumeDeckIdentity'
    ? [routeMessages['deck-identity-premise'](premise.cardName)] : []);
  return [...new Set([...getProcessingLabels(node.processing, manualNodeIds), ...assumptions])];
}

/** 保存する先端の親をたどり、その経路で確定した手順を初手側から返す。 */
export function readRecordedPath(nodes: ReadonlyMap<NodeId, HistoryNode>, tip: ExecutableNode) {
  const path: ExecutableNode[] = [];
  const seen = new Set<NodeId>();
  let current = tip;
  while (true) {
    path.push(current);
    const id = current.parentId;
    if (id === null) break;
    const at = ['nodes', current.id, 'executable', 'parentId'];
    if (seen.has(id)) return fail('parent-cycle', at, id);
    seen.add(id);
    const parent = nodes.get(id);
    if (!parent) return fail('missing-entry', at, id);
    current = parent.executable;
  }
  return { ok: true, value: path.reverse() } as const;
}

/** 保存時に手順と着地点のラベルを固定し、過去の表示を実行用データから独立させる。 */
export function archiveManualLabels(nodes: ReadonlyMap<NodeId, HistoryNode>) {
  const records: HistoryNode[] = [];
  for (const { executable, historical } of nodes.values()) {
    let landing = historical.landing;
    if (landing) {
      const ancestry = readRecordedPath(nodes, executable);
      if (!ancestry.ok) return ancestry;
      landing = { ...landing, manualNodeIds: collectManualNodeIds(ancestry.value) };
    }
    const other = historical.labels.filter(label =>
      label !== labels['manual-step'] && label !== labels['manual-landing']);
    const derived = getMoveLabels(executable, landing?.manualNodeIds);
    records.push({ executable, historical: { ...historical,
      labels: [...other, ...derived.filter(label => !other.includes(label))],
      ...(historical.alternateLanding && landing && { alternateLanding: {
        ...historical.alternateLanding, manualNodeIds: landing.manualNodeIds } }),
      ...(landing && { landing }) } });
  }
  return { ok: true, value: records } as const;
}
