import type { ResponseSearch } from './responseSearch';
import type { Catalog } from '../catalog/definitions';
import type { CheckedState, Diagnostic, Judgment } from '../judgment/judgment';
import { failOperation, type OperationFailure }
  from '../operations/operationMessages';
import { stateChecks, type GameState } from '../state/gameState';
import { observeRecordedReferences } from '../state/recordedReferenceUses';
import { checkRecordedReferences } from '../state/recordedSelection';
import type { CardNameResolver } from './activationConditions';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from './history';
import type { LinkResolution } from './chain';
import type { ClauseOutcome, ExecutableNode } from './history';
import { advanceLifecycle } from './advanceLifecycle';
import { finishLifecycle } from './finishLifecycle';
import { finishMovementEvents } from './movementEvents';
import type { ObserveChoice } from './activationTargets';
import { applyClauses } from './applyClauses';
import type { SharedFieldPins } from './bindFieldEntries';
import { applyPremises, hasRecordedInstance } from './applyPremises';
import { describeNegation, failNode } from './historyMessages';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import { checkRecordedHandPlacement } from './handActivationPlacement';
import { hasUnverifiedResolution } from './trapHandMethod';
import { refuseInapplicableActivation, stageActivationContract } from './applyActivationContract';

/** 当時の判定に上書きせず、解決結果と再判定を呼び出し元へ返す。 */
type AppliedNode = {
  ok: true;
  value: GameState;
  executable: ExecutableNode;
  clauses: readonly ClauseOutcome[];
  resolution?: LinkResolution;
  negation?: Diagnostic;
  judgment?: Judgment;
  checkedStates?: Judgment['checkedStates'];
};

/** 失敗した手順でも、当時の判定と分けて現在の診断を表示できる。 */
export type NodeResult = (OperationFailure & { judgment: Judgment;
  requiredTriggers?: GameState['pendingTriggers'] }) | AppliedNode;

function applyWithPlacement(draft: GameState, node: ExecutableNode, catalog: Catalog,
  resolution: LinkResolution | undefined, intent: 'commit' | 'replay' | 'rejudge',
  shared?: SharedFieldPins,
  getName?: CardNameResolver, observe?: ObserveChoice, search?: ResponseSearch) {
  const current = isEvaluatorAtLeast(node.versions.evaluator, '7');
  const recordedPlacement = current ? checkRecordedHandPlacement(draft, node, catalog) : undefined;
  if (recordedPlacement?.status === '情報不足'
    && recordedPlacement.diagnostic.factKey === 'handActivationSource') return recordedPlacement;
  const contract = stageActivationContract(draft, node, catalog, getName, search);
  const inapplicable = contract && refuseInapplicableActivation(contract.judge());
  const reduced = applyClauses(draft, node, catalog, resolution, intent, shared, getName, observe,
    inapplicable);
  const placement = current ? recordedPlacement : checkRecordedHandPlacement(draft, node, catalog);
  if (placement && !reduced.ok && reduced.status === '条件を満たさない') {
    const diagnostic = nameDiagnosticCard(reduced.diagnostic, draft, catalog, getName);
    return { ...reduced, diagnostic };
  }
  if (placement && placement.status !== '情報不足') return placement;
  if (!reduced.ok) return reduced;
  if (contract) {
    const judgment = contract.judge({ state: reduced.value, clauses: reduced.executable.clauses });
    const refusal = refuseInapplicableActivation(judgment);
    if (refusal) return refusal;
    const hasSpecificFinding = reduced.judgment && reduced.judgment.status !== '合法';
    const replacesFinding = judgment?.finding.code !== 'activation-contract-missing';
    if (judgment && (!hasSpecificFinding || replacesFinding)
      && (reduced.judgment?.status !== '情報不足'
      || judgment.status === '情報不足')) reduced.judgment = judgment;
    if (reduced.judgment?.status === '合法') {
      reduced.judgment = { ...reduced.judgment, evidenceIds: [...new Set([
        ...reduced.judgment.evidenceIds, ...contract.evidenceIds,
      ])] };
    }
  }
  if (placement && (!reduced.judgment || reduced.judgment.status === '合法')) {
    reduced.judgment = { origin: 'recomputed', scope: 'condition', status: placement.status,
      finding: { ...placement.diagnostic, nodeId: node.id }, evidenceIds: [] };
  }
  if (current) finishMovementEvents(reduced.value, node.lifecycle);
  return reduced;
}

/**
 * 無効になったリンクにも逆順で解決の手順を残す。発動無効なら効果を解決せず、
 * 効果無効なら効果を適用しない。いずれも解決時の節はスキップし、支払い済みのコストを残す。
 * 前提・選択・操作・応答の機会は、一手のすべてが整合した場合だけ確定する。
 */
function reduceNode(state: GameState, node: ExecutableNode, catalog: Catalog,
  intent: 'commit' | 'replay' | 'rejudge', shared?: SharedFieldPins, getName?: CardNameResolver,
  observe?: ObserveChoice, search?: ResponseSearch):
  (OperationFailure & { judgment?: Judgment }) | AppliedNode {
  const history = state.history ?? [];
  if (node.parentId !== (history.at(-1)?.nodeId ?? null)
    || history.some(entry => entry.nodeId === node.id)) {
    return failNode('history-prefix-invalid', node.id, ['parentId']);
  }
  if (state.phase !== node.phase) return failNode('history-phase-invalid', node.id, ['phase']);
  if (state.players.self.lifePoints === 0 || state.players.opponent.lifePoints === 0) {
    const failure = failOperation('duel-ended', node.id, ['lifecycle']);
    return { ...failure, diagnostic: { ...failure.diagnostic, nodeId: node.id } };
  }
  const draft = { ...state, players: { ...state.players },
    negatedEffects: state.negatedEffects.filter(entry => entry.duration !== 'endOfTurn'
      || entry.turn === undefined || entry.turn === state.turn) };
  const premiseFailure = applyPremises(draft, node, catalog);
  if (premiseFailure) return premiseFailure;
  observeRecordedReferences(draft, node.lifecycle, ['lifecycle']);
  const resolution = advanceLifecycle(draft, node, catalog);
  if (typeof resolution === 'object') return resolution;
  const reduced = applyWithPlacement(draft, node, catalog, resolution, intent, shared,
    getName, observe, search);
  if (!reduced.ok) return reduced;
  const point = node.lifecycle;
  const { activationChoices, permissionSource, ...applied } = reduced;
  const finishFailure = finishLifecycle(reduced.value, node, catalog, activationChoices,
    permissionSource);
  if (finishFailure) return finishFailure;
  for (const [index, { subject }] of node.usageTransitions.entries()) {
    let id;
    if (subject.scope === 'instance') id = subject.instanceId;
    if (subject.scope === 'occurrence') id = subject.occurrence.instanceId;
    if (id && point.kind !== 'resolve' && isEvaluatorAtLeast(node.versions.evaluator, '7')) {
      const unresolved = checkRecordedReferences(state, [id],
        ['usageTransitions', index, 'subject']);
      if (unresolved) return unresolved;
    }
    if (id && !hasRecordedInstance(reduced.value, id)) {
      return failNode('history-card-missing', node.id, ['usageTransitions', index, 'subject'], id);
    }
  }
  const step = { nodeId: node.id, usageTransitions: node.usageTransitions,
    ...(isEvaluatorAtLeast(node.versions.evaluator, '7') && { recordsDeckActions: true }),
    ...('opens' in point && { windowId: point.opens.id }),
    ...(point.kind === 'activate' && { linkId: point.link.id }),
    ...(point.kind === 'activate' && { chainId: point.link.chainId }),
    ...(point.kind === 'closeChain' && { chainId: point.chainId }) };
  const unverified = hasUnverifiedResolution(state, node, catalog, resolution, reduced.judgment);
  return { ...applied, value: { ...reduced.value, history: [...history, step],
    ...(unverified && { unverifiedResolution: node.id }) },
    ...(resolution && { resolution }),
    ...(point.kind === 'resolve' && resolution && resolution !== 'normal'
      && { negation: describeNegation(resolution, node.id, point.linkId) }) };
}

/** 新しい手順を現行版で確定する。保存した手順は replay を指定して当時の版で再生する。 */
export function applyNode(state: GameState, node: ExecutableNode, catalog: Catalog,
  intent: 'commit' | 'replay' = 'commit',
  getName?: CardNameResolver, search?: ResponseSearch): NodeResult {
  return evaluateNode(state, node, catalog, intent, undefined, getName, undefined, search);
}

/** 選択の共通部分を確定し直すときは、その時点で参照した登場時の効果を使う。 */
export function evaluateNode(state: GameState, node: ExecutableNode, catalog: Catalog,
  intent: 'commit' | 'replay' | 'rejudge', shared?: SharedFieldPins,
  getName?: CardNameResolver, observe?: ObserveChoice, search?: ResponseSearch): NodeResult {
  if (intent !== 'replay') {
    node = { ...node, versions: { ...node.versions, evaluator: CURRENT_EVALUATOR_VERSION } };
  }
  const checks = new Map<string, CheckedState>();
  const result = reduceNode({ ...state, [stateChecks]: checks }, node, catalog, intent, shared,
    getName, observe, search);
  const provenance = checks.size && isEvaluatorAtLeast(node.versions.evaluator, '7')
    ? { checkedStates: [...checks.values()] } : {};
  if (result.ok) {
    delete result.value[stateChecks];
    if (!result.judgment) return { ...result, ...provenance };
    const finding = nameDiagnosticCard(result.judgment.finding, result.value, catalog, getName);
    return { ...result, judgment: { ...result.judgment, ...provenance, finding } };
  }
  const { status } = result;
  const diagnostic = nameDiagnosticCard(result.diagnostic, state, catalog, getName);
  if (result.judgment) return { ...result, diagnostic,
    judgment: { ...result.judgment, ...provenance, finding: diagnostic } };
  let scope: Judgment['scope'] = diagnostic.clauseKey || diagnostic.code === 'definition-missing'
    ? 'clause' : 'invariant';
  if (['activation-condition-unmet', 'activation-source-face-down', 'hand-activation-placement',
    'trap-hand-method-excluded', 'trap-hand-method-unknown']
    .includes(diagnostic.code)) scope = 'condition';
  return { ...result, diagnostic, judgment: { ...provenance, origin: 'recomputed', status, scope,
    finding: diagnostic, evidenceIds: [] } };
}
