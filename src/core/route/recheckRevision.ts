import type { ReadArchive } from '../archive/readArchive';
import type { Catalog } from '../catalog/definitions';
import { applyNode } from '../history/applyNode';
import type { ExecutableNode, HistoryNode } from '../history/history';
import type { NodeId } from '../identifiers';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import type { GameState } from '../state/gameState';
import { bindRecordedChoice } from './checkChoiceBindings';
import { failRoute, routeMessages } from './routeMessages';
import type { Branch } from './route';
import { checkCriticalWindows, findForkIndex, type BranchReplayResult,
  type ReplayedBranch } from './replayBranch';
import { readBranchPath } from './readBranchPath';

/** 再確認を保留した手には、その経路で最初に失敗した手順を示す。 */
export type RevisionStep = { nodeId: NodeId; previousNodeId: NodeId | null } & (
  | { status: 'replayed'; state: GameState; judgment?: Judgment }
  | { status: 'failed'; diagnostic: Diagnostic }
  | { status: 'awaiting-recheck'; blockedBy: NodeId }
);

/** 判定のない手や未確認の手にも、旧版とは独立した閲覧用記録を作る。 */
export function revisionRecord(executable: ExecutableNode, judgment?: Judgment): HistoryNode {
  const { id: nodeId, versions } = executable;
  const code = 'replayed-without-judgment';
  judgment ??= { status: '自動判定未対応', scope: 'move', origin: 'recomputed', evidenceIds: [],
    finding: { nodeId, code, path: [], reason: routeMessages[code](nodeId) } };
  return { executable, historical: { nodeId, versions, summary: judgment.finding.reason,
    judgment, labels: [] } };
}

/** 親から順に共有手順を一度ずつ確認し、失敗した手の盤面を後続に渡さない。 */
export function recheckRevision(archive: ReadArchive, branch: Branch, prefix: GameState,
  records: readonly HistoryNode[], previous: ReadonlyMap<NodeId, NodeId>,
  editedId: NodeId, catalog: Catalog) {
  const steps = new Map<NodeId, RevisionStep>();
  const checked = new Map<NodeId, HistoryNode>();
  const failures = new Map<NodeId, Extract<BranchReplayResult, { ok: false }>>();
  const position = archive.branches.findIndex(entry => entry.ok && entry.value.id === branch.id
    && entry.value.revision === branch.revision);
  for (const { executable: node } of records) {
    const parent = node.parentId && steps.get(node.parentId);
    const identity = { nodeId: node.id, previousNodeId: previous.get(node.id) ?? null };
    if (parent && parent.status !== 'replayed') {
      const blockedBy = parent.status === 'failed' ? parent.nodeId : parent.blockedBy;
      const code = 'awaiting-recheck';
      steps.set(node.id, { ...identity, status: 'awaiting-recheck', blockedBy });
      const finding = { code, nodeId: node.id, path: ['parentId'], detail: blockedBy,
        reason: routeMessages[code](blockedBy) };
      checked.set(node.id, revisionRecord(node, { status: '情報不足', scope: 'move',
        origin: 'recomputed', evidenceIds: [], finding }));
      continue;
    }
    const state = parent ? parent.state : prefix;
    const bound = bindRecordedChoice(archive, branch, node, state, catalog, ['branches', position]);
    const result = bound.ok ? applyNode(state, bound.value, catalog,
      node.id === editedId ? 'commit' : 'replay') : { ...bound, judgment: {
      status: 'ルール上不可能', scope: 'invariant', origin: 'recomputed',
      evidenceIds: [], finding: bound.diagnostic } satisfies Judgment };
    if (!result.ok) {
      const { diagnostic } = result;
      steps.set(node.id, { ...identity, status: 'failed', diagnostic });
      failures.set(node.id, bound.ok ? result : bound);
      checked.set(node.id, revisionRecord(node, result.judgment));
      continue;
    }
    steps.set(node.id, { ...identity, status: 'replayed', state: result.value,
      judgment: result.judgment });
    checked.set(node.id, revisionRecord(result.executable, result.judgment));
  }
  return { steps, checked, failures };
}

/** 共有手順の再確認で得た盤面を使い、枝ごとの分岐点・注記・判定列を復元する。 */
export function finishRevisedBranch(archive: ReadArchive, branch: Branch,
  prefix: Pick<ReplayedBranch, 'path' | 'judgments'>,
  review: ReturnType<typeof recheckRevision>): BranchReplayResult {
  const source = readBranchPath(archive, branch);
  if (!source.ok) return source;
  const { path, at } = source.value;
  if (branch.fork && findForkIndex(path, branch.fork) < 0) {
    return failRoute('fork-point-invalid', [...at, 'fork'], branch.fork.nodeId);
  }
  const tip = review.steps.get(branch.tip)!;
  if (tip.status !== 'replayed') {
    return review.failures.get(tip.status === 'failed' ? tip.nodeId : tip.blockedBy)!;
  }
  const missing = checkCriticalWindows(branch, tip.state, at);
  if (missing) return missing;
  const nodes = [...prefix.path];
  const judgments = [...prefix.judgments ?? []];
  for (const node of path.slice(nodes.length)) {
    nodes.push(review.checked.get(node.id)!.executable);
    const step = review.steps.get(node.id)!;
    if (step.status === 'replayed' && step.judgment) judgments.push(step.judgment);
  }
  return { ok: true, value: { branch, state: tip.state, path: nodes, judgments } };
}
