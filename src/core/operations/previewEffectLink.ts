import type { GameState } from '../state/gameState';
import type { ChainLink } from '../history/chain';
import { advanceLifecycle } from '../history/advanceLifecycle';
import { failNode } from '../history/historyMessages';
import { checkDescribedSource } from '../manual/playerDescribed';
import { CURRENT_EVALUATOR_VERSION } from '../history/history';
import type { OperationContext } from './applyOperations';

/** 発動・解決を試算するときに、その時点で操作の根拠になるリンクを求める。 */
export function getPreviewEffectLink(state: GameState, context: OperationContext,
  pending?: ChainLink) {
  const { activation, phase } = context;
  if (activation && phase && phase !== 'activation') {
    return failNode('clause-phase-invalid', context.nodeId, ['phase']);
  }
  const link = activation?.link ?? pending;
  if (!link || (!activation && (state.window || (phase && phase !== 'resolution')))) return;
  const lifecycle = activation ?? { kind: 'resolve', chainId: link.chainId, linkId: link.id };
  const node = { id: context.nodeId, actor: context.actor ?? link.actor, lifecycle,
    versions: { evaluator: context.evaluator ?? CURRENT_EVALUATOR_VERSION } };
  // 操作だけを試算した盤面では、リンクを解決済みにしない。
  const result = advanceLifecycle(activation ? state : { ...state }, node, context.catalog);
  if (activation) {
    if (typeof result === 'object') return result;
    if (link.effect.kind === 'playerDescribed') {
      const card = state.cards.find(entry => entry.instanceId === link.source.instanceId);
      return checkDescribedSource(node, link.source, card?.owner, ['lifecycle', 'link', 'source'])
        ?? link;
    }
    return link;
  }
  if (result === 'normal') return link;
}
