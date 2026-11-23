import type { ReadArchive } from '../archive/readArchive';
import type { ArchiveIndex } from '../archive/archive';
import { branchKey, deckKey } from '../archive/decodeIndex';
import type { ExecutableNode, HistoricalView } from '../history/history';
import type { NodeId } from '../identifiers';
import type { DecodeResult, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import type { Branch } from './route';
import { failRoute } from './routeMessages';

/** 索引の並びとデータの並びは別なので、どの記録も識別子で引く。 */
function findEntry<T>(entries: DecodeResult<T>[], keyOf: (entry: T) => string,
  key: string, indexed: readonly string[], at: RecordPath) {
  if (indexed.includes(key)) {
    for (const [index, entry] of entries.entries()) {
      if (entry.ok && keyOf(entry.value) === key) return { ...entry, index };
    }
  }
  return fail('missing-entry', at, key);
}

/** 指定した手順に至る親子関係が、実行用の記録でつながるかを確かめる。 */
export function readNodePath(archive: ReadArchive, tip: NodeId, at: RecordPath, through?: NodeId):
  DecodeResult<ExecutableNode[]> {
  const indexed = new Set(archive.index.nodeIds);
  const byId = new Map<NodeId, number>();
  const parentEdges = new Map<NodeId, NodeId | null>();
  const ambiguous = new Set<NodeId>();
  for (const [index, { executable, historical, ancestry }] of archive.nodes.entries()) {
    if (ancestry) {
      if (parentEdges.has(ancestry.id)) ambiguous.add(ancestry.id);
      parentEdges.set(ancestry.id, ancestry.parentId);
    }
    if (executable.ok) byId.set(executable.value.id, index);
    else {
      const id = historical.ok ? historical.value.nodeId : ancestry?.id;
      if (id && !byId.has(id)) byId.set(id, index);
    }
  }
  const path: ExecutableNode[] = [];
  let id: NodeId | null = tip;
  let hasReachedFork = through === undefined;
  const visited = new Set<NodeId>();
  while (id !== null) {
    if (visited.has(id)) return fail('parent-cycle', at, id);
    visited.add(id);
    if (id === through) hasReachedFork = true;
    const index = byId.get(id);
    const entry: DecodeResult<ExecutableNode> | undefined = index === undefined
      ? undefined : archive.nodes[index].executable;
    if (!hasReachedFork) {
      const parent: NodeId | null | undefined = entry?.ok
        ? entry.value.parentId : parentEdges.get(id);
      if (!indexed.has(id) || (!entry?.ok && ambiguous.has(id)) || parent === undefined) {
        return failRoute('fork-ancestry-unknown', at, id);
      }
      id = parent;
      continue;
    }
    if (!indexed.has(id) || index === undefined || !entry) return fail('missing-entry', at, id);
    if (!entry.ok) return { ...entry, diagnostic: { ...entry.diagnostic, nodeId: id } };
    path.push(entry.value);
    id = entry.value.parentId;
    at = ['nodes', index, 'executable', 'parentId'];
  }
  if (!hasReachedFork && through) return failRoute('fork-point-invalid', at, through);
  return { ok: true, value: path.reverse() } as const;
}

/** 初手が一つの旧形式と、各ルートの最初の手順に初手を保存した形式を照合する。 */
export function checkRootOpening(index: ArchiveIndex, rootId: NodeId, openingId: string,
  at: RecordPath) {
  const { rootOpenings, openingIds } = index;
  const bound = rootOpenings?.find(root => root.nodeId === rootId)?.openingId
    ?? (!rootOpenings && openingIds.length === 1 ? openingIds[0] : undefined);
  if (bound === undefined) return failRoute('root-opening-unknown', at, rootId);
  if (bound !== openingId) return failRoute('root-opening-mismatch', at, rootId);
}

/** 実行に必要な初手と親の列だけを読み、別の枝や当時の表示の破損を切り離す。 */
export function readBranchPath(archive: ReadArchive, ref: Pick<Branch, 'id' | 'revision'>,
  through?: NodeId) {
  const key = branchKey(ref);
  const record = findEntry(archive.branches, branchKey, key,
    archive.index.branches.map(branchKey), ['index', 'branches']);
  if (!record.ok) return record;
  const at = ['branches', record.index];
  const branch = record.value;
  if (key === branchKey(archive.index.baseline) && archive.index.baseline.tip !== branch.tip) {
    return fail('baseline-tip-mismatch', ['index', 'baseline', 'tip']);
  }
  const opening = findEntry(archive.openings, entry => entry.id, branch.openingId,
    archive.index.openingIds, [...at, 'openingId']);
  if (!opening.ok) return opening;
  const deck = findEntry(archive.decks, deckKey, deckKey(opening.value.deck),
    archive.index.decks.map(deckKey), ['openings', opening.index, 'deck']);
  if (!deck.ok) return deck;
  const path = readNodePath(archive, branch.tip, [...at, 'tip'], through);
  if (!path.ok) return path;
  const rootId = path.value[0].id;
  const mismatch = checkRootOpening(archive.index, rootId, branch.openingId, [...at, 'openingId']);
  if (mismatch) return mismatch;
  // 初期の形式では、自由記述は先端の閲覧用記録だけにある。
  const historical = archive.nodes.find(({ historical }) =>
    historical.ok && historical.value.nodeId === branch.tip)?.historical;
  const annotated = restoreBranchNotes(branch, historical?.ok ? historical.value : undefined);
  const value = { opening: opening.value, path: path.value, branch: annotated, at };
  return { ok: true, value } as const;
}

/** 初期形式では先端の着地点にだけ保存していた注記を取り出す。 */
export function restoreBranchNotes(branch: Branch, historical?: HistoricalView): Branch {
  if (branch.notes || !historical?.landing || historical.landingBranches) return branch;
  const { interruptionDetails, unresolved, stopReason } = historical.landing;
  return { ...branch, notes: { interruptionDetails, unresolved, stopReason } };
}
