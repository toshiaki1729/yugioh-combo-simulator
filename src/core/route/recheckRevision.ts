import type { ReadArchive } from '../archive/readArchive';
import type { Catalog } from '../catalog/definitions';
import { applyNode, evaluateNode } from '../history/applyNode';
import { failNode } from '../history/historyMessages';
import type { ExecutableNode, HistoricalView, HistoryNode } from '../history/history';
import type { NodeId } from '../identifiers';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import type { ObserveChoice } from '../history/activationTargets';
import type { CardNameResolver } from '../history/activationConditions';
import type { GameState } from '../state/gameState';
import { bindRecordedChoice } from './checkChoiceBindings';
import { replayWithReferenceChecks } from './checkRevisedReferences';
import { isEvaluatorAtLeast } from '../history/history';
import { failRoute, routeMessages } from './routeMessages';
import type { Branch } from './route';
import { checkCriticalWindows, findForkIndex, readDrawCorrectionJudgment, type BranchReplayResult,
  type ReplayedBranch } from './replayBranch';
import { recoverChoiceOrigins } from './recoverChoiceOrigins';
import { readBranchPath } from './readBranchPath';
import type { DecodeResult } from '../decoding/decoder';

type RecheckTarget = NodeId | { commit: ReadonlySet<NodeId>;
  drawHolds?: { issues: ReadonlyMap<NodeId, Diagnostic>; correction?: Diagnostic } } | {
  issues: ReadonlyMap<NodeId, Judgment>;
  originChecks: ReadonlyMap<NodeId, ObserveChoice>;
  manualCommitments: ReadonlySet<NodeId>;
  getName?: CardNameResolver;
};

/** 再確認を保留した手には、その経路で最初に失敗した手順を示す。 */
export type RevisionStep = { nodeId: NodeId; previousNodeId: NodeId | null } & (
  | { status: 'replayed'; state: GameState; judgment?: Judgment }
  | { status: 'failed'; diagnostic: Diagnostic }
  | { status: 'awaiting-recheck'; blockedBy: NodeId }
);

function makeReplayFallback(nodeId: NodeId, historical?: HistoricalView,
  checkedStates?: Judgment['checkedStates']): Judgment {
  // 操作ごとの確認内容だけを引き継ぎ、訂正前の失敗や検査した状態は引き継がない。
  const canReuse = historical && historical.operationsApplied !== false
    && historical.judgment.status === '自動判定未対応'
    && historical.judgment.finding.code === 'move-not-evaluated';
  const code = 'replayed-without-judgment';
  const finding = canReuse
    ? { nodeId, code: 'move-not-evaluated', path: ['nodes', nodeId],
      reason: historical.judgment.finding.reason }
    : { nodeId, code, path: [], reason: routeMessages[code](nodeId) };
  return { status: '自動判定未対応', scope: 'move', origin: 'recomputed', evidenceIds: [],
    finding, ...(checkedStates && { checkedStates }) };
}

/** 判定のない手や未確認の手にも、旧版とは独立した閲覧用記録を作る。 */
export function revisionRecord(executable: ExecutableNode,
  judgment: Judgment = makeReplayFallback(executable.id),
  operationsApplied?: boolean): HistoryNode {
  const { id: nodeId, versions } = executable;
  return { executable, historical: { nodeId, versions, summary: judgment.finding.reason,
    judgment, labels: [], ...(operationsApplied !== undefined && { operationsApplied }) } };
}

function evaluateRevisionNode(bound: DecodeResult<ExecutableNode>, state: GameState,
  catalog: Catalog, target: RecheckTarget) {
  if (!bound.ok) return { ...bound, judgment: { status: 'ルール上不可能', scope: 'invariant',
    origin: 'recomputed', evidenceIds: [], finding: bound.diagnostic } satisfies Judgment };
  const node = bound.value;
  if (typeof target === 'string' || 'commit' in target) {
    const commit = typeof target === 'string' ? target === node.id : target.commit.has(node.id);
    return applyNode(state, node, catalog, commit ? 'commit' : 'replay');
  }
  const issue = target.issues.get(node.id);
  if (issue) return { ok: false as const, judgment: issue, diagnostic: issue.finding };
  const result = evaluateNode(state, node, catalog, 'rejudge', undefined, target.getName,
    target.originChecks.get(node.id));
  if (!result.ok && result.missingChoiceKey !== undefined) {
    const { path, clauseKey } = result.diagnostic;
    const failure = failNode('choice-not-recorded', node.id, [...path, 'choices'],
      result.missingChoiceKey, clauseKey);
    return { ...failure, judgment: { ...result.judgment, status: failure.status,
      finding: failure.diagnostic } };
  }
  if (!result.ok) return result;
  // 発動を自動で照合できても、解決の手動処理は当時の確定元を参照する。
  const current = result.value;
  const restore = target.manualCommitments.has(node.id) && !current.manualNodeIds.includes(node.id);
  const value = restore ? { ...current, manualNodeIds: [...current.manualNodeIds, node.id] }
    : current;
  return { ...result, value, executable: { ...result.executable, clauses: result.clauses } };
}

/** 手順の訂正では指定した一手、定義の再確認では全手順を現行版で評価する。 */
export function recheckRevision(archive: ReadArchive, branch: Branch, prefix: GameState,
  records: readonly HistoryNode[], previous: ReadonlyMap<NodeId, NodeId>,
  target: RecheckTarget, catalog: Catalog, original = archive) {
  const steps = new Map<NodeId, RevisionStep>();
  const checked = new Map<NodeId, HistoryNode>();
  const failures = new Map<NodeId, Extract<BranchReplayResult, { ok: false }>>();
  const originals = prefix.identitySources ?? prefix.cards;
  const stableOriginals = new Set(originals.map(row => row.instanceId));
  const drawHolds = typeof target === 'object' && 'commit' in target
    ? target.drawHolds : undefined;
  const position = archive.branches.findIndex(entry => entry.ok && entry.value.id === branch.id
    && entry.value.revision === branch.revision);
  for (const { executable, historical } of records) {
    // revisionOf は系譜の先頭で、同じ選択を行った版を示すとは限らない。
    const source = previous.get(executable.id) ?? executable.id;
    const isSubmitted = typeof target === 'string' ? target === executable.id
      : 'commit' in target && target.commit.has(executable.id);
    const isRejudging = typeof target === 'object' && 'issues' in target;
    const node = isSubmitted || isRejudging ? executable
      : recoverChoiceOrigins(original, branch, executable, source, catalog).executable;
    const parent = node.parentId && steps.get(node.parentId);
    const identity = { nodeId: node.id, previousNodeId: previous.get(node.id) ?? null };
    const held = !isSubmitted && !isRejudging && readDrawCorrectionJudgment(historical);
    const drawIssue = drawHolds?.issues.get(node.id) ?? (held ? held.finding : undefined);
    if (!drawIssue && parent && parent.status !== 'replayed') {
      const blockedBy = parent.status === 'failed' ? parent.nodeId : parent.blockedBy;
      const code = 'awaiting-recheck';
      steps.set(node.id, { ...identity, status: 'awaiting-recheck', blockedBy });
      const finding = { code, nodeId: node.id, path: ['parentId'], detail: blockedBy,
        reason: routeMessages[code](blockedBy) };
      checked.set(node.id, revisionRecord(node, { status: '情報不足', scope: 'move',
        origin: 'recomputed', evidenceIds: [], finding }, false));
      continue;
    }
    const state = parent?.status === 'replayed' ? parent.state : prefix;
    const intent = isRejudging ? 'rejudge' : 'replay';
    const bound = bindRecordedChoice(archive, branch, node, state, catalog,
      ['branches', position], intent);
    const checksReferences = !isSubmitted && !isRejudging && previous.has(node.id)
      && isEvaluatorAtLeast(node.versions.evaluator, '7');
    const result = drawIssue ? refuseDrawCorrection(drawIssue) : checkBound();
    function checkBound() {
      if (bound.ok && checksReferences) {
        return replayWithReferenceChecks(original, bound.value, source, state, catalog,
          stableOriginals, previous, branch, drawHolds?.correction);
      }
      return evaluateRevisionNode(bound, state, catalog, target);
    }
    if (!result.ok) {
      const { diagnostic } = result;
      steps.set(node.id, { ...identity, status: 'failed', diagnostic });
      failures.set(node.id, bound.ok || drawIssue ? result : bound);
      checked.set(node.id, revisionRecord(node, result.judgment, false));
      continue;
    }
    steps.set(node.id, { ...identity, status: 'replayed', state: result.value,
      judgment: result.judgment });
    const judgment = result.judgment
      ?? makeReplayFallback(node.id, historical, result.checkedStates);
    checked.set(node.id, revisionRecord(result.executable, judgment, true));
  }
  return { steps, checked, failures };
}

function refuseDrawCorrection(diagnostic: Diagnostic) {
  const judgment: Judgment = { status: '情報不足', scope: 'move', origin: 'recomputed',
    evidenceIds: [], finding: diagnostic };
  return { ok: false as const, diagnostic, judgment };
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
