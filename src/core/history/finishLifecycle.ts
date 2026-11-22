import type { Catalog } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { checkSource } from './checkSource';
import type { ExecutableNode, LifecyclePoint } from './history';
import { failNode } from './historyMessages';

// コストを払い終えるまで、新しいリンクは無効にする対象に含めない。
function commitLink(state: GameState, node: ExecutableNode, catalog: Catalog,
  point: Extract<LifecyclePoint, { kind: 'activate' }>) {
  const { link, respondsTo, opens } = point;
  const links = state.chain?.links ?? [];
  const activationChoices = node.clauses.filter(clause => clause.choices.length)
    .map(({ clauseKey, choices }) => ({ clauseKey, choices }));
  let cleanupSource;
  if (findEffectDefinition(catalog, link.effect)?.requiresSourceCleanup) {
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
    ...(cleanupSource && { cleanupSource }), ...(respondsTo && { respondsTo }),
    ...(activationChoices.length && { activationChoices }) }] };
  state.window = opens;
  state.pendingTriggers = state.pendingTriggers.slice(1);
}

/** 召喚やチェーン終了時の移動を適用した盤面で、次の応答の機会を確定する。 */
export function finishLifecycle(state: GameState, node: ExecutableNode, catalog: Catalog) {
  const point = node.lifecycle;
  if (point.kind === 'activate') return commitLink(state, node, catalog, point);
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
