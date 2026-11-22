import type { Catalog } from '../catalog/definitions';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import { failOperation, type OperationFailure } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import type { LinkResolution } from './chain';
import type { ClauseOutcome, ExecutableNode } from './history';
import { advanceLifecycle } from './advanceLifecycle';
import { finishLifecycle } from './finishLifecycle';
import { applyClauses } from './applyClauses';
import { applyPremises, hasRecordedInstance } from './applyPremises';
import { describeActivation, describeNegation, failNode } from './historyMessages';

/** 当時の判定に上書きせず、解決結果と再判定を呼び出し元へ返す。 */
export type NodeResult = OperationFailure | {
  ok: true;
  value: GameState;
  clauses: readonly ClauseOutcome[];
  resolution?: LinkResolution;
  negation?: Diagnostic;
  judgment?: Judgment;
};

/**
 * 無効になったリンクにも逆順で解決の手順を残す。発動無効なら効果を解決せず、
 * 効果無効なら効果を適用しない。いずれも解決時の節はスキップし、支払い済みのコストを残す。
 * 前提・選択・操作・応答の機会は、一手のすべてが整合した場合だけ確定する。
 */
export function applyNode(state: GameState, node: ExecutableNode, catalog: Catalog): NodeResult {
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
  const premiseFailure = applyPremises(draft, node);
  if (premiseFailure) return premiseFailure;
  const resolution = advanceLifecycle(draft, node);
  if (typeof resolution === 'object') return resolution;
  const reduced = applyClauses(draft, node, catalog, resolution);
  if (!reduced.ok) return reduced;
  const point = node.lifecycle;
  const finishFailure = finishLifecycle(reduced.value, node, catalog);
  if (finishFailure) return finishFailure;
  for (const [index, { subject }] of node.usageTransitions.entries()) {
    let id;
    if (subject.scope === 'instance') id = subject.instanceId;
    if (subject.scope === 'occurrence') id = subject.occurrence.instanceId;
    if (id && !hasRecordedInstance(reduced.value, id)) {
      return failNode('history-card-missing', node.id, ['usageTransitions', index, 'subject'], id);
    }
  }
  const step = { nodeId: node.id, usageTransitions: node.usageTransitions,
    ...('opens' in point && { windowId: point.opens.id }),
    ...(point.kind === 'activate' && { linkId: point.link.id }),
    ...(point.kind === 'activate' && { chainId: point.link.chainId }),
    ...(point.kind === 'closeChain' && { chainId: point.chainId }) };
  return { ...reduced, value: { ...reduced.value, history: [...history, step] },
    ...(resolution && { resolution }),
    ...(point.kind === 'resolve' && resolution && resolution !== 'normal'
      && { negation: describeNegation(resolution, node.id, point.linkId) }),
    ...(point.kind === 'activate' && { judgment: describeActivation(node.id) }) };
}
