import type { InstanceId, OccurrenceId } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import { NORMAL_SUMMONS_PER_TURN } from '../state/initialState';
import type { GameState } from '../state/gameState';
import type { LocatedCard } from '../state/cards';
import { findFieldOccurrence, isField, matchesLocation, sharesSlot } from '../state/locations';
import { resolveOperationCard } from '../state/recordedSelection';
import { checkHandActivationPermission, checkSource } from './checkSource';
import { isEvaluatorAtLeast, usesLegacySpellRules } from './history';
import type { ActivationChoices, ChainLink } from './chain';
import type { ExecutableNode, LifecyclePoint } from './history';
import { checkTriggerOrder } from './triggerOrder';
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

function checkActivationPlacement(link: ChainLink, node: ExecutableNode, isSet: boolean,
  placement: ReturnType<typeof findActivationPlacement>) {
  const path = ['lifecycle', 'link', 'source'];
  const { effect, source: { instanceId, location } } = link;
  if (placement && isField(location) && location.face === 'up'
    && isEvaluatorAtLeast(node.versions.evaluator, '7')) {
    return failNode('card-activation-face-up', node.id, path, instanceId);
  }
  if (effect.domain === 'pendulum' && location.zone === 'hand'
    && placement?.position !== 'pendulum') {
    return failNode('pendulum-zone-required', node.id, path, instanceId);
  }
  if (!effect.kind || effect.domain !== 'spellTrap') return;
  if (effect.activation === 'effect') {
    if (placement || isSet) return failNode('description-placement', node.id, path);
    return;
  }
  if ((!isSet && link.source.location.zone !== 'hand') || !placement
    || (placement.zone !== 'spellTrap' && placement.zone !== 'fieldSpell')
    || placement.controller !== node.actor
    || (placement.position === 'pendulum' && effect.activation !== 'stayOnField')) {
    return failNode('description-placement', node.id, path);
  }
}

/** 魔法・罠カード自体の発動時に、発動できる時点とセットされた登場を確認する。 */
export function checkSetActivation(state: GameState, node: ExecutableNode, catalog: Catalog) {
  if (node.lifecycle.kind !== 'activate') return;
  const { link } = node.lifecycle;
  const { effect, handActivationPermission } = link;
  const placement = findActivationPlacement(node, link);
  const isScale = effect.domain === 'pendulum' || placement?.position === 'pendulum';
  if (effect.domain !== 'spellTrap' && !handActivationPermission && !isScale) return;
  const { instanceId, location } = link.source;
  const isSet = (location.zone === 'spellTrap' || location.zone === 'fieldSpell')
    && location.face === 'down';
  const path = ['lifecycle', 'link', 'source'];
  const invalid = checkActivationPlacement(link, node, isSet, placement);
  if (invalid) return invalid;
  const card = catalog.cards.find(entry => entry.konamiId === effect.konamiId);
  const isTrap = card?.attributes.kinds?.includes('trap');
  const isQuickPlay = card?.isQuickPlaySpell && !isScale;
  const isOwnTurn = node.actor === state.turnPlayer;
  const needsPermission = location.zone === 'hand' && placement && !isOwnTurn
    && effect.domain === 'spellTrap' && isQuickPlay;
  if (handActivationPermission && !needsPermission) {
    return failNode('effect-timing-invalid', node.id,
      ['lifecycle', 'link', 'handActivationPermission']);
  }
  const isLegacy = usesLegacySpellRules(node.versions.evaluator);
  if (needsPermission && (handActivationPermission || !isLegacy)) {
    return checkHandActivationPermission(state, link, catalog, node.versions.evaluator);
  }
  if (!isSet && !(location.zone === 'hand' && placement)) return;
  if (isSet) {
    if (!placement || !sharesSlot(placement, location)
      || placement.occurrenceId !== location.occurrenceId) {
      return failNode('set-slot-invalid', node.id, path, instanceId);
    }
    const source = state.cards.find(entry => entry.instanceId === instanceId);
    const setTurn = source?.setTurn;
    if (setTurn !== undefined && setTurn > state.turn) {
      return failNode('future-set-turn', node.id, path, instanceId);
    }
    const definition = findEffectDefinition(catalog, effect);
    const isLimited = !isOwnTurn || isTrap || isQuickPlay;
    if (isLimited && !definition?.canActivateOnSetTurn && !source?.canActivateOnSetTurn) {
      if (setTurn === undefined) return failNode('set-turn-unknown', node.id, path, instanceId);
      if (setTurn === state.turn) return failNode('set-turn-invalid', node.id, path, instanceId);
    }
  }
  if (isScale || (card?.attributes.kinds?.includes('spell') && !isTrap && !isQuickPlay)) {
    const isMainPhase = state.phase === 'main1' || state.phase === 'main2';
    if (!isOwnTurn || !isMainPhase || state.chain || state.window || state.pendingTriggers.length) {
      return failNode('effect-timing-invalid', node.id, path);
    }
  }
}

// コストを払い終えるまで、新しいリンクは無効にする対象に含めない。
function commitLink(state: GameState, node: ExecutableNode, catalog: Catalog,
  point: Extract<LifecyclePoint, { kind: 'activate' }>,
  activationChoices: readonly ActivationChoices[], permissionSource?: LocatedCard) {
  const { link, respondsTo, opens } = point;
  const links = state.chain?.links ?? [];
  const activationPlacement = findActivationPlacement(node, link);
  const definition = findEffectDefinition(catalog, link.effect);
  const appliedActivationClauses = node.clauses.filter(clause => clause.status === 'applied'
    && (!clause.effect || findEffectDefinition(catalog, clause.effect) === definition)
    && definition?.clauses.some(entry => entry.requiresApplied === clause.clauseKey))
    .map(clause => clause.clauseKey);
  let cleanupSource;
  const manualCleanup = link.effect.kind && link.effect.domain === 'spellTrap'
    && link.effect.activation === 'sendToGraveyard';
  if (manualCleanup || definition?.requiresSourceCleanup) {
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
    ...(permissionSource && { permissionSource }),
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
  activationChoices: readonly ActivationChoices[], permissionSource?: LocatedCard) {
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
  if (point.kind === 'activate') {
    return commitLink(state, node, catalog, point, activationChoices, permissionSource);
  }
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
    const failure = checkSource(state, source, node.id, path, [], undefined,
      node.versions.evaluator);
    if (failure) return failure;
  }
  state.window = point.opens;
  if (isEvaluatorAtLeast(node.versions.evaluator, '7')) {
    const invalid = checkTriggerOrder(state, catalog, node, triggers);
    if (invalid) return invalid;
  }
  state.pendingTriggers = triggers;
}

/** すでに場を離れたカードや、同じ個体の再登場には終了時の移動を適用しない。 */
export function checkChainCleanup(state: GameState, node: ExecutableNode) {
  const evaluator = node.versions.evaluator;
  const outstanding = new Map<OccurrenceId, InstanceId>();
  const toGraveyard = new Set<OccurrenceId>();
  for (const { link, cleanupSource, disposalNode } of state.chain!.links) {
    if (!cleanupSource) continue;
    const { occurrenceId } = cleanupSource;
    const card = findFieldOccurrence(state, cleanupSource, evaluator);
    if (card) {
      outstanding.set(occurrenceId, card.instanceId);
      if (link.effect.kind || disposalNode !== undefined) toGraveyard.add(occurrenceId);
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
      const target = resolveOperationCard(state, instanceId, evaluator, at);
      if (!target.ok) return target;
      if (!isField(location) || !target.card
        || outstanding.get(location.occurrenceId) !== target.card.instanceId
        || isField(operation.to) || (toGraveyard.has(location.occurrenceId)
          && (operation.to.zone !== 'graveyard' || operation.reason !== 'send'))) {
        return failNode('chain-cleanup-unbound', node.id, at, instanceId, key);
      }
      outstanding.delete(location.occurrenceId);
    }
  }
  const [missing] = outstanding.values();
  if (missing) return failNode('chain-cleanup-missing', node.id, ['clauses'], missing);
}
