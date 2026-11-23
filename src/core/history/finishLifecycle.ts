import type { InstanceId, OccurrenceId } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import { NORMAL_SUMMONS_PER_TURN } from '../state/initialState';
import type { GameState } from '../state/gameState';
import { isField, matchesLocation } from '../state/locations';
import { checkSource } from './checkSource';
import type { ActivationChoices, ChainLink } from './chain';
import type { ExecutableNode, LifecyclePoint } from './history';
import { failNode } from './historyMessages';

// 手札で発動する効果と、発動のために手札から場に置いたカードを区別する。
function findActivationPlacement(node: ExecutableNode, link: ChainLink) {
  for (const clause of node.clauses) {
    for (const operation of clause.operations) {
      if (operation.kind === 'move' && operation.reason === 'place' && operation.cause === 'rule'
        && operation.card.instanceId === link.source.instanceId
        && matchesLocation(operation.card.location, link.source.location) && isField(operation.to)
        && operation.to.face === 'up') return operation.to;
    }
  }
}

// コストを払い終えるまで、新しいリンクは無効にする対象に含めない。
function commitLink(state: GameState, node: ExecutableNode, catalog: Catalog,
  point: Extract<LifecyclePoint, { kind: 'activate' }>,
  activationChoices: readonly ActivationChoices[]) {
  const { link, respondsTo, opens } = point;
  const links = state.chain?.links ?? [];
  const activationPlacement = findActivationPlacement(node, link);
  const definition = findEffectDefinition(catalog, link.effect);
  const appliedActivationClauses = node.clauses.filter(clause => clause.status === 'applied'
    && (!clause.effect || findEffectDefinition(catalog, clause.effect) === definition)
    && definition?.clauses.some(entry => entry.requiresApplied === clause.clauseKey))
    .map(clause => clause.clauseKey);
  let cleanupSource;
  if (definition?.requiresSourceCleanup) {
    const { instanceId, location: origin } = link.source;
    const location = activationPlacement ?? (isField(origin) ? origin
      : state.cards.find(card => card.instanceId === instanceId)?.location);
    if (location && isField(location)) {
      cleanupSource = { instanceId, occurrenceId: location.occurrenceId };
    } else {
      return failNode('source-mismatch', node.id, ['lifecycle', 'link', 'source'], instanceId);
    }
  }
  const refs = [...node.versions.definitions,
    ...node.clauses.flatMap(clause => clause.effect ?? [])];
  const auxiliaryEffects = refs.filter((ref, index) => {
    const def = findEffectDefinition(catalog, ref);
    return def?.timing.opportunity === 'continuous' && def !== definition
      && refs.findIndex(other => findEffectDefinition(catalog, other) === def) === index;
  });
  state.chain = { id: link.chainId, links: [...links, { link, status: 'pending',
    ...(activationPlacement && { activationPlacement }),
    ...(appliedActivationClauses.length && { appliedActivationClauses }),
    ...(auxiliaryEffects.length && { auxiliaryEffects }),
    ...(cleanupSource && { cleanupSource }), ...(respondsTo && { respondsTo }),
    ...(activationChoices.length && { activationChoices }) }] };
  state.window = opens;
  state.pendingTriggers = state.pendingTriggers.slice(1);
}

/** 召喚やチェーン終了時の移動を適用した盤面で、次の応答の機会を確定する。 */
export function finishLifecycle(state: GameState, node: ExecutableNode, catalog: Catalog,
  activationChoices: readonly ActivationChoices[]) {
  const point = node.lifecycle;
  if (point.kind === 'endTurn') {
    const next = state.turnPlayer === 'self' ? 'opponent' : 'self';
    const previous = state.turnPlayer;
    state.players[previous] = { ...state.players[previous], normalSummonsRemaining: 0 };
    state.players[next] = { ...state.players[next],
      normalSummonsRemaining: NORMAL_SUMMONS_PER_TURN };
    state.turnPlayer = next;
    state.turn++;
    state.phase = 'draw';
    state.restrictions = state.restrictions.filter(rule =>
      rule.definition.duration !== 'endOfTurn');
    state.negatedEffects = state.negatedEffects.filter(effect => effect.duration !== 'endOfTurn');
    return;
  }
  if (point.kind === 'activate') return commitLink(state, node, catalog, point, activationChoices);
  if (point.kind !== 'procedure' && point.kind !== 'closeChain') return;
  if (point.kind === 'closeChain') {
    state.chain = null;
    state.restrictions = state.restrictions.filter(rule =>
      rule.definition.duration !== 'endOfChain');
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

/** すでに場を離れたカードや、同じ個体の再登場には終了時の移動を適用しない。 */
export function checkChainCleanup(state: GameState, node: ExecutableNode) {
  const outstanding = new Map<OccurrenceId, InstanceId>();
  for (const { cleanupSource } of state.chain!.links) {
    if (!cleanupSource) continue;
    const { instanceId, occurrenceId } = cleanupSource;
    const location = state.cards.find(card => card.instanceId === instanceId)?.location;
    if (location && isField(location) && location.occurrenceId === occurrenceId) {
      outstanding.set(occurrenceId, instanceId);
    }
  }
  for (const [index, clause] of node.clauses.entries()) {
    const path = ['clauses', index];
    const key = clause.clauseKey;
    if (clause.status !== 'applied' || clause.effect || clause.choices.length) {
      return failNode('clause-outcome-invalid', node.id, path, key, key);
    }
    for (const [offset, operation] of clause.operations.entries()) {
      const at = [...path, 'operations', offset];
      if (operation.kind === 'expireRestriction') continue;
      if (operation.kind !== 'move' || operation.cause !== 'rule') {
        return failNode('clause-outcome-invalid', node.id, at, key, key);
      }
      const { instanceId, location } = operation.card;
      if (!isField(location) || outstanding.get(location.occurrenceId) !== instanceId
        || isField(operation.to)) {
        return failNode('chain-cleanup-unbound', node.id, at, instanceId, key);
      }
      outstanding.delete(location.occurrenceId);
    }
  }
  const [missing] = outstanding.values();
  if (missing) return failNode('chain-cleanup-missing', node.id, ['clauses'], missing);
}
