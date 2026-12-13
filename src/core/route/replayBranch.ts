import type { ReadArchive } from '../archive/readArchive';
import { branchKey } from '../archive/decodeIndex';
import type { Catalog } from '../catalog/definitions';
import type { Opening } from '../deck/deck';
import type { DecodeResult, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { applyNode, evaluateNode, type NodeResult } from '../history/applyNode';
import type { Judgment } from '../judgment/judgment';
import type { ExecutableNode, HistoryNode } from '../history/history';
import type { GameState } from '../state/gameState';
import { createInitialState } from '../state/initialState';
import { readBranchPath } from './readBranchPath';
import type { Branch, ForkPoint } from './route';
import { failRoute } from './routeMessages';
import { getSharedFieldPins, locateChoice, matchesChoicePrefix } from './choiceFork';
import { bindRecordedChoice } from './checkChoiceBindings';
import { findResolvingLink } from '../history/bindingReferences';
import type { NodeId } from '../identifiers';

type BranchReference = Pick<Branch, 'id' | 'revision'>;
type WindowFork = Extract<ForkPoint, { kind: 'window' }>;
type ChoiceFork = Extract<ForkPoint, { kind: 'choice' }>;

/** 経路を読めない診断と、一手を再生して得た判定を区別する。 */
export type BranchReplayResult = DecodeResult<ReplayedBranch> | Extract<NodeResult, { ok: false }>;

/** 着地点の投影や次の手の入力に使う、初手から先端までの確定した経路。 */
export interface ReplayedBranch {
  branch: Branch;
  path: readonly ExecutableNode[];
  state: GameState;
  judgments?: readonly Judgment[];
}

/** 分岐元として指定した機会や選択が、その経路の手順に残っているか確かめる。 */
export function findForkIndex(path: readonly ExecutableNode[], point: ForkPoint) {
  return path.findIndex(node => {
    if (point.kind === 'decision') {
      if (node.id !== point.nodeId || node.id === point.originNodeId) return false;
      const { lifecycle } = node;
      if (point.decision === 'triggerOrder') {
        return 'triggerOrder' in lifecycle && !!lifecycle.triggerOrder?.length;
      }
      return node.actor === 'self' && (lifecycle.kind === 'activate'
        || lifecycle.kind === 'procedure' || lifecycle.kind === 'resolve');
    }
    if (point.kind === 'choice') {
      return node.id === (point.alternativeNodeId ?? point.nodeId)
        && !!locateChoice(node, point);
    }
    return node.id === point.nodeId && 'opens' in node.lifecycle
      && node.lifecycle.opens.id === point.windowId;
  });
}

/** 再生した経路に残った応答の機会と、マスカン候補の指定を照合する。 */
export function checkCriticalWindows(branch: Branch, state: GameState, at: RecordPath) {
  for (const [index, id] of branch.criticalWindows.entries()) {
    if (!state.history?.some(step => step.windowId === id)) {
      const position = [...at, 'criticalWindows', index];
      return failRoute('critical-window-missing', position, branch.tip, id);
    }
  }
}

/** 保存時の根拠も手動処理の照合に使う。 */
export function includeArchiveEvidence(catalog: Catalog, archive: ReadArchive): Catalog {
  const sources = archive.evidence.flatMap(entry => entry.ok ? [entry.value] : []);
  return { ...catalog, evidence: [...catalog.evidence, ...sources] };
}

/** 選び直しが必要な手は、保存した訂正の理由を保つ。 */
export function readDrawCorrectionJudgment(historical: HistoryNode['historical']) {
  const { judgment, operationsApplied } = historical;
  if (operationsApplied === false && judgment.finding.code === 'draw-correction-recheck') {
    return judgment;
  }
}

/** 初手から指定した経路を再生し、訂正や分岐で使う直前の盤面を得る。 */
export function replayPath(opening: Opening, branch: Branch, path: readonly ExecutableNode[],
  catalog: Catalog, at: RecordPath, archive: ReadArchive,
  beforeNode?: (node: ExecutableNode, state: GameState) => void) {
  let state = createInitialState(opening);
  const nodes: ExecutableNode[] = [];
  const judgments: Judgment[] = [];
  const held = new Map(archive.nodes.flatMap(({ historical }) => {
    const judgment = historical.ok && readDrawCorrectionJudgment(historical.value);
    return judgment && historical.ok ? [[historical.value.nodeId, judgment] as const] : [];
  }));
  for (const node of path) {
    const review = held.get(node.id);
    if (review) return { ok: false, diagnostic: review.finding, judgment: review } as const;
    const bound = bindRecordedChoice(archive, branch, node, state, catalog, at);
    if (!bound.ok) return bound;
    const result = applyNode(state, bound.value, catalog, 'replay');
    if (!result.ok) return result;
    beforeNode?.(bound.value, state);
    state = result.value;
    nodes.push(bound.value);
    if (result.judgment) judgments.push(result.judgment);
  }
  return { ok: true, value: { state, path: nodes, judgments } } as const;
}

/** 指定した版の先端まで、保存した初手と各手順の結果から盤面を再生する。 */
export function replayBranch(archive: ReadArchive, ref: BranchReference, catalog: Catalog,
  beforeNode?: (node: ExecutableNode, state: GameState) => void,
  stopBefore?: NodeId): BranchReplayResult {
  const result = readBranchPath(archive, ref, stopBefore);
  if (!result.ok) return result;
  const { opening, branch, at } = result.value;
  const path = stopBefore ? result.value.path.slice(0, -1) : result.value.path;
  const fork = branch.fork;
  const anchor = fork?.kind === 'choice' ? fork.alternativeNodeId ?? fork.nodeId : fork?.nodeId;
  if (fork && (!stopBefore || path.some(node => node.id === anchor))
    && findForkIndex(path, fork) < 0) {
    return failRoute('fork-point-invalid', [...at, 'fork'], fork.nodeId);
  }
  const played = replayPath(opening, branch, path, includeArchiveEvidence(catalog, archive),
    at, archive, beforeNode);
  if (!played.ok) return played;
  const missing = !stopBefore && checkCriticalWindows(branch, played.value.state, at);
  if (missing) return missing;
  return { ok: true, value: { branch, ...played.value } };
}

/** 応答の機会を開いた手順は共有し、選択を変える場合は選択を含む一手を差し替える。 */
export function forkBranch(archive: ReadArchive, source: BranchReference, next: BranchReference,
  point: WindowFork | (ChoiceFork & { alternative: ExecutableNode }), catalog: Catalog):
  BranchReplayResult {
  if (archive.index.branches.some(entry => branchKey(entry) === branchKey(next))) {
    return fail('duplicate-id', ['index', 'branches'], branchKey(next));
  }
  const target = point.kind === 'choice' ? point.alternativeNodeId ?? point.nodeId : point.nodeId;
  const result = readBranchPath(archive, source, target);
  if (!result.ok) return result;
  const { opening, branch, path } = result.value;
  const index = findForkIndex(path, point);
  const at = [...result.value.at, 'fork'];
  if (index < 0) return failRoute('fork-point-invalid', at, point.nodeId);
  const shared = path.slice(0, point.kind === 'window' ? index + 1 : index);
  catalog = includeArchiveEvidence(catalog, archive);
  const played = replayPath(opening, branch, shared, catalog, result.value.at, archive);
  if (!played.ok) return played;
  let { state } = played.value;
  const prefix = played.value.path;
  const sharedWindows = shared.flatMap(({ lifecycle }) =>
    'opens' in lifecycle ? [lifecycle.opens.id] : []);
  let fork: ForkPoint;
  if (point.kind === 'choice') {
    const { alternative, choiceKey } = point;
    if (archive.index.nodeIds.includes(alternative.id)) {
      return fail('duplicate-id', [...at, 'alternative', 'id'], alternative.id);
    }
    const bound = bindRecordedChoice(archive, branch, path[index], state, catalog, result.value.at);
    if (!bound.ok) return bound;
    const resolving = findResolvingLink(state, path[index]);
    if (!matchesChoicePrefix(path[index], alternative, point, catalog, resolving?.link, state)) {
      return failRoute('fork-point-invalid', [...at, 'alternative'], alternative.id);
    }
    const match = locateChoice(path[index], point)!;
    const clauseKey = match.clause.clauseKey;
    const choiceOrigin = { nodeId: path[index].id, clauseKey, choiceKey };
    const { revisionOf, ...outcome } = alternative;
    const node = { ...outcome, choiceOrigin };
    const pins = getSharedFieldPins(path[index], match.index, state);
    const applied = evaluateNode(state, node, catalog, 'commit', pins);
    if (!applied.ok) return applied;
    state = applied.value;
    prefix.push(applied.executable);
    if (applied.judgment) played.value.judgments.push(applied.judgment);
    fork = { kind: 'choice', alternativeNodeId: alternative.id, ...choiceOrigin };
  } else {
    fork = point;
  }
  const { context, openingId, goal } = branch;
  const alternative: Branch = { id: next.id, revision: next.revision, context, openingId,
    ...(branch.landingViewer && { landingViewer: branch.landingViewer }),
    tip: prefix.at(-1)!.id, fork, memo: [], notes: { interruptionDetails: [], unresolved: [] },
    criticalWindows: branch.criticalWindows.filter(id => sharedWindows.includes(id)),
    ...(goal && { goal: { ...goal, result: 'unassessed' } }),
  };
  return { ok: true, value: { branch: alternative, path: prefix, state,
    judgments: played.value.judgments } };
}
