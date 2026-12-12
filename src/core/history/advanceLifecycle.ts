import type { InstanceId } from '../identifiers';
import { addLinkReferences } from '../state/deckCopyExchange';
import type { GameState } from '../state/gameState';
import { hasOccurrenceNegation, isField, recordNegationCheck } from '../state/locations';
import type { OperationFailure } from '../operations/operationMessages';
import { checkRecordedReferences } from '../state/recordedSelection';
import type { ChainLink, ChainState, LinkResolution }
  from './chain';
import type { Catalog } from '../catalog/definitions';
import { checkResponseWindow, matchesWindow, matchesTrigger } from './checkResponseWindow';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast, usesResponseRules } from './history';
import type { ExecutableNode, LifecyclePoint } from './history';
import { failNode } from './historyMessages';
import { confirmHandSource } from '../state/confirmDeckSelection';
import { checkSource } from './checkSource';
import { checkReservedHandChoice, checkReservedInstance } from '../operations/moveRules';
import { hasValidLinkWindow } from './checkLinkWindow';
import { checkActivationCopyFacts } from './activationCopyFacts';

export { matchesWindow } from './checkResponseWindow';

type LifecycleNode = Pick<ExecutableNode, 'id' | 'actor' | 'lifecycle'> & {
  versions: Pick<ExecutableNode['versions'], 'evaluator'> };

function checkSources(state: GameState, node: LifecycleNode, link: ChainLink, catalog: Catalog) {
  for (const field of ['source', 'grantSource'] as const) {
    const source = link[field];
    if (!source) continue;
    const path = ['lifecycle', 'link', field];
    if (isEvaluatorAtLeast(node.versions.evaluator, '7') && source.location.zone !== 'hand') {
      const reserved = checkReservedInstance(state, source.instanceId, path, 'reserved-hand-choice',
        { actor: node.actor, card: source });
      if (reserved) return { ...reserved, diagnostic: { ...reserved.diagnostic, nodeId: node.id } };
    }
    if (source.location.zone === 'hand' && usesResponseRules(node.versions.evaluator)) {
      if (field === 'source' && source.location.player !== link.actor) {
        return failNode('source-mismatch', node.id, path, source.instanceId);
      }
      const named = (field === 'grantSource' || link.effect.domain !== 'granted')
        && Boolean(link.effect.konamiId);
      const result = confirmHandSource(state, source, catalog, link.actor, named,
        node.versions.evaluator);
      if (!result.ok) {
        return { ...result, diagnostic: { ...result.diagnostic, nodeId: node.id, path } };
      }
      Object.assign(state, result.value);
    }
    const failure = checkSource(state, source, node.id, path, [link.actor],
      field === 'source' ? link.actor : undefined, node.versions.evaluator);
    if (failure) return failure;
  }
}

function checkActivation(state: GameState, node: LifecycleNode,
  point: Extract<LifecyclePoint, { kind: 'activate' }>, catalog: Catalog) {
  const { link, respondsTo, opens } = point;
  const { chain, window, pendingTriggers } = state;
  if (!matchesWindow(window, respondsTo) || (chain && window?.kind !== 'link')) {
    return failNode('window-mismatch', node.id, ['lifecycle', 'respondsTo']);
  }
  const links = chain?.links ?? [];
  if (link.actor !== node.actor || link.committedAt !== node.id || opens.linkId !== link.id
    || opens.chainId !== link.chainId || (chain && chain.id !== link.chainId)
    || link.number !== links.length + 1 || links.some(entry => entry.link.id === link.id)
    || state.history?.some(entry => entry.linkId === link.id
      || (!chain && entry.chainId === link.chainId))) {
    return failNode('link-mismatch', node.id, ['lifecycle', 'link'], link.id);
  }
  const response = usesResponseRules(node.versions.evaluator) && respondsTo;
  if (!response && pendingTriggers.length && !matchesTrigger(link, pendingTriggers[0])) {
    return failNode('trigger-order-invalid', node.id, ['lifecycle', 'link']);
  }
  const reserved = checkReservedHandChoice(state, link.source, node.versions.evaluator,
    ['lifecycle', 'link', 'source'], undefined, node.actor);
  if (reserved) return { ...reserved, diagnostic: { ...reserved.diagnostic, nodeId: node.id } };
  if (isEvaluatorAtLeast(node.versions.evaluator, '7')) {
    const unresolved = checkRecordedReferences(state, [link.source.instanceId,
      ...(link.grantSource ? [link.grantSource.instanceId] : [])], ['lifecycle', 'link']);
    if (unresolved) return unresolved;
    const issue = checkActivationCopyFacts(state, link, catalog);
    if (issue) return issue;
  }
  const sourceIssue = checkSources(state, node, link, catalog);
  if (sourceIssue || !response) return sourceIssue;
  const issue = checkResponseWindow(state, response, node.actor, catalog, link.source,
    node.id, link, node.versions.evaluator);
  if (issue) return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: node.id } };
}

/** 未解決のリンクについて、発動時の登場にかかった無効も含めて判別する。 */
export function classifyLinkResolution(state: GameState,
  next: ChainState['links'][number], evaluator = CURRENT_EVALUATOR_VERSION): LinkResolution {
  if (next.status === 'activationNegated' || next.status === 'effectNegated') {
    return next.status;
  }
  const { instanceId } = next.link.source;
  const location = next.activationPlacement ?? next.link.source.location;
  if (!isField(location)) return 'normal';
  const departed = state.departedNegatedOccurrences?.find(entry =>
    (typeof entry === 'string' ? entry : entry.occurrenceId) === location.occurrenceId);
  if (departed) {
    recordNegationCheck(state, location.occurrenceId,
      typeof departed === 'string' ? undefined : departed.startsAt);
    return 'instanceNegated';
  }
  return hasOccurrenceNegation(state, { instanceId, location }, evaluator)
    ? 'instanceNegated' : 'normal';
}

function resolveLink(state: GameState, node: LifecycleNode,
  point: Extract<LifecyclePoint, { kind: 'resolve' }>): OperationFailure | LinkResolution {
  const chain = state.chain;
  const next = chain?.links.filter(entry => entry.status !== 'resolved').at(-1);
  if (state.window || !chain || point.chainId !== chain.id || !next
    || point.linkId !== next.link.id || node.actor !== next.link.actor) {
    return failNode('resolution-order-invalid', node.id, ['lifecycle'], point.linkId);
  }
  if (usesResponseRules(node.versions.evaluator)) {
    const bound = new Set<InstanceId>();
    addLinkReferences(bound, next);
    state.boundChoiceInstances = [...bound];
  }
  const resolution = classifyLinkResolution(state, next, node.versions.evaluator);
  state.chain = { ...chain, links: chain.links.map(entry => entry === next
    ? { ...entry, status: 'resolved', resolution } : entry) };
  return resolution;
}

/** 操作と同じ下書きにだけ、リンクとその応答の機会を記録する。 */
export function advanceLifecycle(
  state: GameState, node: LifecycleNode, catalog: Catalog,
): OperationFailure | LinkResolution | undefined {
  const point = node.lifecycle;
  if (!hasValidLinkWindow(state)) return failNode('invalid-link-window', node.id, ['window']);
  if ('opens' in point && (state.window?.id === point.opens.id
    || state.history?.some(entry => entry.windowId === point.opens.id))) {
    return failNode('window-mismatch', node.id, ['lifecycle', 'opens']);
  }
  switch (point.kind) {
    case 'activate': return checkActivation(state, node, point, catalog);
    case 'resolve': return resolveLink(state, node, point);
    case 'pass': {
      if (!matchesWindow(state.window, point.window)) {
        return failNode('window-mismatch', node.id, ['lifecycle', 'window']);
      }
      if (state.pendingTriggers.length) {
        return failNode('trigger-order-invalid', node.id, ['lifecycle', 'window']);
      }
      // リンクへの応答は発動者の相手から、それ以外の機会はターンプレイヤーからパスする。
      const lastPasser = state.chain?.links.at(-1)?.link.actor
        ?? (state.turnPlayer === 'self' ? 'opponent' : 'self');
      if (node.actor !== lastPasser) return failNode('pass-actor-invalid', node.id, ['actor']);
      state.window = null;
      return;
    }
    case 'endTurn':
      if (state.chain || state.window || state.pendingTriggers.length
        || state.turnPlayer !== node.actor) {
        return failNode('turn-end-invalid', node.id, ['lifecycle']);
      }
      break;
    case 'procedure':
      if (state.chain || state.window) return failNode('window-mismatch', node.id, ['lifecycle']);
      break;
    case 'closeChain':
      if (state.window || state.chain?.id !== point.chainId || point.opens.chainId !== point.chainId
        || state.chain.links.some(entry => entry.status !== 'resolved')) {
        return failNode('chain-close-invalid', node.id, ['lifecycle'], point.chainId);
      }
      break;
  }
}
