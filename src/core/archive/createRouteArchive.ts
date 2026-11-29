import type { Branch, ChoiceOrigin } from '../route/route';
import type { RouteArchive } from './archive';
import { deckKey, decodeArchiveIndex, SAVE_FORMAT_VERSION } from './decodeIndex';
import { fail } from '../decoding/messages';
import { matchesRecord } from '../decoding/recordEquality';
import type { DecodeResult } from '../decoding/decoder';
import type { HistoryNode } from '../history/history';
import type { NodeId } from '../identifiers';
import { failRoute } from '../route/routeMessages';
import { locateChoice, locateChoiceCounterparts, refersToSameChoice } from '../route/choiceFork';
import { archiveManualLabels } from '../manual/manualLabels';
import { archiveSharedLandings } from './archiveSharedLandings';

/** 共有ノードをまとめ、枝だけに保存されていた旧形式の選択元も実行用記録に結び付ける。 */
export function collectRouteNodes(records: readonly HistoryNode[], branches: readonly Branch[]) {
  const origins = new Map<NodeId, ChoiceOrigin>();
  const sources = new Map(records.map(({ executable }) => [executable.id, executable]));
  for (const [index, { fork }] of branches.entries()) {
    if (fork?.kind !== 'choice' || !fork.alternativeNodeId) continue;
    const replacement = sources.get(fork.alternativeNodeId);
    const source = sources.get(fork.nodeId);
    if (replacement && (!locateChoice(replacement, fork)
      || (source && !locateChoiceCounterparts(source, replacement, fork)))) {
      return failRoute('fork-point-invalid', ['branches', index, 'fork'], replacement.id);
    }
    const previous = origins.get(fork.alternativeNodeId);
    if (previous && !refersToSameChoice(previous, fork)) {
      return failRoute('fork-point-invalid', ['branches', index, 'fork'], fork.alternativeNodeId);
    }
    const clauseKey = previous?.clauseKey ?? fork.clauseKey;
    origins.set(fork.alternativeNodeId, { nodeId: fork.nodeId, choiceKey: fork.choiceKey,
      ...(clauseKey !== undefined && { clauseKey }) });
  }
  const nodes = new Map<NodeId, HistoryNode>();
  for (const [index, record] of records.entries()) {
    const { id, choiceOrigin } = record.executable;
    const declared = origins.get(id);
    if (declared && choiceOrigin && !refersToSameChoice(declared, choiceOrigin)) {
      return failRoute('fork-point-invalid', ['nodes', index, 'executable', 'choiceOrigin'], id);
    }
    const node = declared && !choiceOrigin
      ? { ...record, executable: { ...record.executable, choiceOrigin: declared } } : record;
    const sourceId = node.executable.choiceOrigin?.nodeId;
    if (sourceId && !sources.has(sourceId)) {
      const path = ['nodes', index, 'executable', 'choiceOrigin', 'nodeId'];
      const missing = fail('missing-entry', path, sourceId);
      return { ...missing, diagnostic: { ...missing.diagnostic, nodeId: id } };
    }
    const previous = nodes.get(id);
    if (previous && !matchesRecord(previous, node)) {
      return failRoute('shared-node-conflict', ['nodes', index], id);
    }
    nodes.set(id, node);
  }
  return { ok: true, value: nodes } as const;
}

function bindRootOpenings(nodes: ReadonlyMap<NodeId, HistoryNode>, branches: readonly Branch[],
  openingIds: readonly string[]) {
  const roots = new Map<NodeId, string>();
  for (const [index, branch] of branches.entries()) {
    let current = nodes.get(branch.tip);
    const visited = new Set<NodeId>();
    if (!current) return fail('missing-entry', ['branches', index, 'tip'], branch.tip);
    while (current.executable.parentId !== null) {
      const { id, parentId } = current.executable;
      if (visited.has(id)) return fail('parent-cycle', ['branches', index, 'tip'], id);
      visited.add(id);
      current = nodes.get(parentId);
      if (!current) return fail('missing-entry', ['nodes', id, 'executable', 'parentId'], parentId);
    }
    const root = current.executable.id;
    if (!openingIds.includes(branch.openingId)) {
      return fail('missing-entry', ['branches', index, 'openingId'], branch.openingId);
    }
    const fork = branch.fork;
    if (fork?.kind === 'choice' && fork.alternativeNodeId
      && fork.alternativeNodeId !== root && !visited.has(fork.alternativeNodeId)) {
      return failRoute('fork-point-invalid', ['branches', index, 'fork'], fork.alternativeNodeId);
    }
    // 最初の一手を差し替えた場合、親が共通でなくても選択の両側は同じ初手に属する。
    const at = ['branches', index, 'openingId'];
    while (current) {
      const { id, choiceOrigin } = current.executable;
      if (visited.has(id)) return failRoute('fork-point-invalid', at, id);
      visited.add(id);
      if (roots.has(id) && roots.get(id) !== branch.openingId) {
        return failRoute('root-opening-mismatch', at, id);
      }
      roots.set(id, branch.openingId);
      if (!choiceOrigin) break;
      current = nodes.get(choiceOrigin.nodeId);
      if (!current) return fail('missing-entry', ['branches', index, 'fork'], choiceOrigin.nodeId);
      if (current.executable.parentId !== null) return failRoute('fork-point-invalid', at, id);
    }
  }
  const value = [...roots].map(([nodeId, openingId]) => ({ nodeId, openingId }));
  return { ok: true, value } as const;
}

/** 比較元を明示し、共有する手順と初手を各枝に複製せずに索引を作る。 */
export function createRouteArchive(
  baseline: Branch,
  entries: Omit<RouteArchive, 'index' | 'branches'> & Partial<Pick<RouteArchive, 'index'>>,
  alternatives: readonly Branch[] = [],
): DecodeResult<RouteArchive> {
  const { id, revision, tip, context } = baseline;
  const branches = [baseline, ...alternatives];
  const collected = collectRouteNodes(entries.nodes, branches);
  if (!collected.ok) return collected;
  const openingIds = entries.openings.map(opening => opening.id);
  const roots = bindRootOpenings(collected.value, branches, openingIds);
  if (!roots.ok) return roots;
  const index = decodeArchiveIndex({
    saveFormatVersion: SAVE_FORMAT_VERSION, context, baseline: { id, revision, tip },
    decks: entries.decks.map(({ deckId, revision }) => ({ deckId, revision })),
    openingIds, nodeIds: [...collected.value.keys()], rootOpenings: roots.value,
    branches: branches.map(({ id, revision }) => ({ id, revision })),
  }, ['index']);
  if (!index.ok) return index;
  const decks = new Set(index.value.decks.map(deckKey));
  for (const [position, opening] of entries.openings.entries()) {
    const key = deckKey(opening.deck);
    if (!decks.has(key)) return fail('missing-entry', ['openings', position, 'deck'], key);
  }
  const shared = archiveSharedLandings(collected.value, branches, entries.index?.branches);
  if (!shared.ok) return shared;
  const archived = archiveManualLabels(collected.value);
  if (!archived.ok) return archived;
  return { ok: true, value: { ...entries, nodes: archived.value,
    branches: shared.value, index: index.value } };
}
