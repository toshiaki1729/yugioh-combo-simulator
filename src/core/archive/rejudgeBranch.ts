import type { Catalog } from '../catalog/definitions';
import type { DecodeResult } from '../decoding/decoder';
import type { ExecutableNode, HistoryNode } from '../history/history';
import type { NodeId } from '../identifiers';
import type { ObserveChoice } from '../history/activationTargets';
import type { CardNameResolver } from '../history/activationConditions';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import { compareNodeJudgments, getJudgedOutcome, type JudgedOutcome }
  from '../judgment/compareNodeJudgments';
import type { recheckManualNode } from '../manual/recheckManualNode';
import { readBranchPath } from '../route/readBranchPath';
import { recheckRevision } from '../route/recheckRevision';
import { recoverChoiceOrigins } from '../route/recoverChoiceOrigins';
import { checkCriticalWindows, findForkIndex, includeArchiveEvidence, readDrawCorrectionJudgment }
  from '../route/replayBranch';
import type { Branch } from '../route/route';
import { failRoute, routeMessages } from '../route/routeMessages';
import { createInitialState } from '../state/initialState';
import type { ReadArchive } from './readArchive';
import { rebindDefinitions } from './rebindDefinitions';

type Difference = { nodeId: NodeId; previous: JudgedOutcome; current: JudgedOutcome };

/** 再確認の差分。未確認の子孫には最初に止まった手順を残す。 */
export interface BranchRejudgment {
  changed: Difference[];
  wordingOnly: Difference[];
  awaitingRecheck: { nodeId: NodeId; blockedBy: NodeId; diagnostic: Diagnostic;
    definitionIssue?: Diagnostic }[];
  blockedAt?: Diagnostic;
  manual: ReturnType<typeof recheckManualNode>[];
}

function prepareRecheck(archive: ReadArchive, branch: Branch, path: readonly ExecutableNode[],
  catalog: Catalog, getName?: CardNameResolver) {
  const issues = new Map<NodeId, Judgment>();
  const originChecks = new Map<NodeId, ObserveChoice>();
  const manualCommitments = new Set(path.flatMap(node =>
    node.processing.mode === 'manual' && node.processing.committedAt === node.id ? [node.id] : []));
  const manual = new Map<NodeId, ReturnType<typeof recheckManualNode>>();
  const records = new Map<NodeId, DecodeResult<HistoryNode>>();
  const selected = new Set(path.map(node => node.id));
  const sources = new Set(path.flatMap(node => node.choiceOrigin?.nodeId ?? []));
  for (const entry of archive.branches) {
    const fork = entry.ok && entry.value.fork;
    if (fork && fork.kind === 'choice' && fork.alternativeNodeId
      && selected.has(fork.alternativeNodeId)) sources.add(fork.nodeId);
  }
  // 選択分岐の照合元も同じ版にそろえる。別の経路の手は評価しない。
  const nodes = archive.nodes.map(entry => {
    if (!entry.executable.ok) return entry;
    const original = entry.executable.value;
    if (!selected.has(original.id) && !sources.has(original.id)) return entry;
    const rebound = rebindDefinitions(original, catalog, path, getName);
    const { manual: assessment } = rebound;
    const recovered = recoverChoiceOrigins(archive, branch, rebound.executable, original.id,
      catalog, true);
    const { executable } = recovered;
    if (selected.has(executable.id)) {
      const historical = entry.historical;
      const held = historical.ok && readDrawCorrectionJudgment(historical.value);
      const issue = held || rebound.issue;
      if (issue) issues.set(executable.id, issue);
      if (recovered.checkOrigin) originChecks.set(executable.id, recovered.checkOrigin);
      if (assessment.status !== 'automatic') manual.set(executable.id, assessment);
      records.set(executable.id, historical.ok
        ? { ok: true, value: { executable, historical: historical.value } } : historical);
    }
    return { ...entry, executable: { ok: true as const, value: executable } };
  });
  return { records, archive: { ...archive, nodes }, issues, originChecks,
    manual, manualCommitments, getName };
}

function compareResults(path: readonly ExecutableNode[], records: readonly HistoryNode[],
  review: ReturnType<typeof recheckRevision>, prepared: ReturnType<typeof prepareRecheck>) {
  const report: BranchRejudgment = {
    changed: [], wordingOnly: [], awaitingRecheck: [], manual: [],
  };
  for (const [i, { executable, historical }] of records.entries()) {
    const nodeId = executable.id;
    const step = review.steps.get(nodeId)!;
    const checked = review.checked.get(nodeId)!;
    const manual = prepared.manual.get(nodeId);
    if (manual) {
      const mode = checked.executable.processing;
      if (step.status === 'replayed' && 'manualPermission' in manual && manual.manualPermission) {
        report.manual.push({ ...manual, canCheckPermission: mode.mode === 'automatic'
          || !mode.manualPermission,
          status: mode.mode === 'automatic' ? 'now-verifiable' : 'not-verifiable' });
      } else report.manual.push(manual);
    }
    if (step.status === 'awaiting-recheck') {
      const issue = prepared.issues.get(nodeId);
      report.awaitingRecheck.push({ nodeId, blockedBy: step.blockedBy,
        diagnostic: checked.historical.judgment.finding,
        ...(issue && { definitionIssue: issue.finding }) });
      continue;
    }
    const applied = step.status === 'replayed';
    if (step.status === 'failed') report.blockedAt = step.diagnostic;
    let judgment = checked.historical.judgment;
    const code = 'move-not-evaluated';
    if (applied && !step.judgment && historical.judgment.finding.code === code) {
      judgment = { status: '自動判定未対応', scope: 'move', origin: 'recomputed', evidenceIds: [],
        finding: { nodeId, code, path: ['nodes', nodeId], reason: routeMessages[code](nodeId) } };
    }
    const { status, finding } = historical.judgment;
    let previouslyApplied = historical.operationsApplied;
    if (previouslyApplied === undefined && status === '合法') previouslyApplied = true;
    if (status === 'ルール上不可能' || status === '条件を満たさない'
      || finding.code === 'awaiting-recheck') previouslyApplied = false;
    const previous = getJudgedOutcome(path[i], historical.judgment, previouslyApplied);
    const current = getJudgedOutcome(checked.executable, judgment, applied);
    const rebound = getJudgedOutcome(executable, historical.judgment, previouslyApplied);
    const difference = compareNodeJudgments(rebound, current);
    const row = { nodeId, previous, current };
    if (difference === 'changed') report.changed.push(row);
    if (difference === 'wording-only') report.wordingOnly.push(row);
  }
  return report;
}

/** 保存した初手と選択を指定カタログの現行定義で再確認し、当時の記録を保つ。 */
export function rejudgeBranch(archive: ReadArchive, ref: Pick<Branch, 'id' | 'revision'>,
  catalog: Catalog, getName?: CardNameResolver): DecodeResult<BranchRejudgment> {
  const source = readBranchPath(archive, ref);
  if (!source.ok) return source;
  const { branch, path, opening, at } = source.value;
  if (branch.fork && findForkIndex(path, branch.fork) < 0) {
    return failRoute('fork-point-invalid', [...at, 'fork'], branch.fork.nodeId);
  }
  const combined = includeArchiveEvidence(catalog, archive);
  const prepared = prepareRecheck(archive, branch, path, combined, getName);
  const records: HistoryNode[] = [];
  for (const node of path) {
    const record = prepared.records.get(node.id)!;
    if (!record.ok) return record;
    records.push(record.value);
  }
  const review = recheckRevision(prepared.archive, branch, createInitialState(opening),
    records, new Map(), prepared, combined);
  const tip = review.steps.get(branch.tip)!;
  if (tip.status === 'replayed') {
    const invalid = checkCriticalWindows(branch, tip.state, at);
    if (invalid) return invalid;
  }
  return { ok: true, value: compareResults(path, records, review, prepared) };
}
