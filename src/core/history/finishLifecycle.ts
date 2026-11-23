import type { Catalog } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { checkSource } from './checkSource';
import type { ActivationChoices } from './chain';
import type { ExecutableNode, LifecyclePoint } from './history';
import { failNode } from './historyMessages';

// コストを払い終えるまで、新しいリンクは無効にする対象に含めない。
function commitLink(state: GameState, node: ExecutableNode, catalog: Catalog,
  point: Extract<LifecyclePoint, { kind: 'activate' }>,
  activationChoices: readonly ActivationChoices[]) {
  const { link, respondsTo, opens } = point;
  const links = state.chain?.links ?? [];
  const definition = findEffectDefinition(catalog, link.effect);
  const appliedActivationClauses = node.clauses.filter(clause => clause.status === 'applied'
    && (!clause.effect || findEffectDefinition(catalog, clause.effect) === definition)
    && definition?.clauses.some(entry => entry.requiresApplied === clause.clauseKey))
    .map(clause => clause.clauseKey);
  let cleanupSource;
  if (definition?.requiresSourceCleanup) {
    const { instanceId, location: origin } = link.source;
    const location = isField(origin) ? origin
      : state.cards.find(card => card.instanceId === instanceId)?.location;
    if (location && isField(location)) {
      cleanupSource = { instanceId, occurrenceId: location.occurrenceId };
    } else {
      return failNode('source-mismatch', node.id, ['lifecycle', 'link', 'source'], instanceId);
    }
  }
  state.chain = { id: link.chainId, links: [...links, { link, status: 'pending',
    ...(appliedActivationClauses.length && { appliedActivationClauses }),
    ...(cleanupSource && { cleanupSource }), ...(respondsTo && { respondsTo }),
    ...(activationChoices.length && { activationChoices }) }] };
  state.window = opens;
  state.pendingTriggers = state.pendingTriggers.slice(1);
}

/** 召喚やチェーン終了時の移動を適用した盤面で、次の応答の機会を確定する。 */
export function finishLifecycle(state: GameState, node: ExecutableNode, catalog: Catalog,
  activationChoices: readonly ActivationChoices[]) {
  const point = node.lifecycle;
  if (point.kind === 'activate') return commitLink(state, node, catalog, point, activationChoices);
  if (point.kind !== 'procedure' && point.kind !== 'closeChain') return;
  if (point.kind === 'closeChain') {
    state.chain = null;
    state.negatedEffects = state.negatedEffects.filter(entry => entry.duration !== 'endOfChain');
    delete state.departedNegatedOccurrences;
  }
  const triggers = point.triggerOrder ?? [];
  for (const [index, { source }] of triggers.entries()) {
    const path = ['lifecycle', 'triggerOrder', index, 'source'];
    const failure = checkSource(state, source, node.id, path, []);
    if (failure) return failure;
  }
  state.pendingTriggers = triggers;
  state.window = point.opens;
}
