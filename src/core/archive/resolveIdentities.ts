import type { DecodeResult, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import type { NodeId } from '../identifiers';
import type { ReadArchive } from './readArchive';

/** 同じ識別子を主張する記録のうち、他の記録から一意に特定できるものだけを残す。 */
export function resolveDuplicates<T>(
  entries: DecodeResult<T>[], keyOf: (value: T) => string, pathOf: (index: number) => RecordPath,
  isConfirmed?: (value: T, index: number) => boolean,
): DecodeResult<T>[] {
  const groups = new Map<string, { indices: number[]; confirmed: number[] }>();
  entries.forEach((entry, i) => {
    if (!entry.ok) return;
    const key = keyOf(entry.value);
    const group = groups.get(key) ?? { indices: [], confirmed: [] };
    group.indices.push(i);
    if (isConfirmed?.(entry.value, i)) group.confirmed.push(i);
    groups.set(key, group);
  });
  const resolved = [...entries];
  for (const [key, { indices, confirmed }] of groups) {
    if (indices.length === 1) continue;
    const keeper = confirmed.length === 1 ? confirmed[0] : undefined;
    for (const i of indices) {
      if (i !== keeper) resolved[i] = fail('duplicate-id', pathOf(i), key);
    }
  }
  return resolved;
}

/** 実行用と閲覧用の識別子を互いに照合し、食い違いは索引で特定できる側に限って採用する。 */
export function resolveNodeIds(
  nodes: ReadArchive['nodes'], indexedIds: readonly NodeId[], path: RecordPath,
): ReadArchive['nodes'] {
  const indexed = new Set(indexedIds);
  const pairs = nodes.map(({ executable, historical }) =>
    executable.ok && historical.ok && executable.value.id === historical.value.nodeId);
  const payloads = resolveDuplicates(nodes.map(node => node.executable), value => value.id,
    i => [...path, i, 'executable', 'id'], (value, i) => pairs[i] && indexed.has(value.id));
  const views = resolveDuplicates(nodes.map(node => node.historical), value => value.nodeId,
    i => [...path, i, 'historical', 'nodeId'], (value, i) => pairs[i] && indexed.has(value.nodeId));
  return nodes.map((node, i) => {
    let executable = payloads[i];
    let historical = views[i];
    if (pairs[i] || !node.executable.ok || !node.historical.ok) {
      return { ...node, executable, historical };
    }
    const hasIndexedPayload = executable.ok && indexed.has(executable.value.id);
    const hasIndexedView = historical.ok && indexed.has(historical.value.nodeId);
    if (executable.ok && (!hasIndexedPayload || hasIndexedView)) {
      executable = fail('node-id-mismatch', [...path, i, 'executable', 'id']);
    }
    if (historical.ok && (!hasIndexedView || hasIndexedPayload)) {
      historical = fail('node-id-mismatch', [...path, i, 'historical', 'nodeId']);
    }
    return { executable, historical };
  });
}
