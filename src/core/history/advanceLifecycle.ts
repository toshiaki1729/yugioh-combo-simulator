import type { GameState } from '../state/gameState';
import { isField, matchesLocation } from '../state/locations';
import type { OperationFailure } from '../operations/operationMessages';
import type { ChainLink, ChainState, LinkResolution, OrderedTrigger, ResponseWindow }
  from './chain';
import type { ExecutableNode, LifecyclePoint } from './history';
import { failNode } from './historyMessages';
import { checkSource } from './checkSource';
import { checkReservedHandChoice } from '../operations/moveRules';
import { hasValidLinkWindow } from './checkLinkWindow';

type LifecycleNode = Pick<ExecutableNode, 'id' | 'actor' | 'lifecycle'> & {
  versions: Pick<ExecutableNode['versions'], 'evaluator'> };

/** 記録した応答先を、機会の ID とチェーン上の位置で照合する。 */
export function matchesWindow(left?: ResponseWindow | null, right?: ResponseWindow | null) {
  if (!left || !right) return !left && !right;
  if (left.kind !== right.kind || left.id !== right.id) return false;
  if (left.kind === 'link' && right.kind === 'link') {
    return left.chainId === right.chainId && left.linkId === right.linkId;
  }
  return left.kind !== 'afterChain'
    || (right.kind === 'afterChain' && left.chainId === right.chainId);
}

function matchesTrigger(link: ChainLink, trigger: OrderedTrigger) {
  const { source, effect } = trigger;
  return !link.effect.kind && link.source.instanceId === source.instanceId
    && matchesLocation(link.source.location, source.location)
    && link.effect.konamiId === effect.konamiId && link.effect.effectKey === effect.effectKey
    && link.effect.domain === effect.domain && link.effect.revision === effect.revision
    && link.effect.printedLabel === effect.printedLabel;
}

function checkSources(state: GameState, node: LifecycleNode, link: ChainLink) {
  for (const field of ['source', 'grantSource'] as const) {
    const source = link[field];
    if (!source) continue;
    const path = ['lifecycle', 'link', field];
    const failure = checkSource(state, source, node.id, path, [link.actor],
      field === 'source' ? link.actor : undefined);
    if (failure) return failure;
  }
}

function checkActivation(state: GameState, node: LifecycleNode,
  point: Extract<LifecyclePoint, { kind: 'activate' }>) {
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
  if (pendingTriggers.length && !matchesTrigger(link, pendingTriggers[0])) {
    return failNode('trigger-order-invalid', node.id, ['lifecycle', 'link']);
  }
  const reserved = checkReservedHandChoice(state, link.source, node.versions.evaluator,
    ['lifecycle', 'link', 'source']);
  if (reserved) return { ...reserved, diagnostic: { ...reserved.diagnostic, nodeId: node.id } };
  return checkSources(state, node, link);
}

/** 未解決のリンクについて、発動時の登場にかかった無効も含めて判別する。 */
export function classifyLinkResolution(state: GameState,
  next: ChainState['links'][number]): LinkResolution {
  if (next.status === 'activationNegated' || next.status === 'effectNegated') {
    return next.status;
  }
  const { instanceId } = next.link.source;
  const location = next.activationPlacement ?? next.link.source.location;
  const isNegated = isField(location)
    && (state.departedNegatedOccurrences?.includes(location.occurrenceId)
      || state.negatedEffects.some(({ occurrence }) => occurrence.instanceId === instanceId
        && occurrence.occurrenceId === location.occurrenceId));
  return isNegated ? 'instanceNegated' : 'normal';
}

function resolveLink(state: GameState, node: LifecycleNode,
  point: Extract<LifecyclePoint, { kind: 'resolve' }>): OperationFailure | LinkResolution {
  const chain = state.chain;
  const next = chain?.links.filter(entry => entry.status !== 'resolved').at(-1);
  if (state.window || !chain || point.chainId !== chain.id || !next
    || point.linkId !== next.link.id || node.actor !== next.link.actor) {
    return failNode('resolution-order-invalid', node.id, ['lifecycle'], point.linkId);
  }
  const resolution = classifyLinkResolution(state, next);
  state.chain = { ...chain, links: chain.links.map(entry => entry === next
    ? { ...entry, status: 'resolved', resolution } : entry) };
  return resolution;
}

/** 操作と同じ下書きにだけ、リンクとその応答の機会を記録する。 */
export function advanceLifecycle(
  state: GameState, node: LifecycleNode,
): OperationFailure | LinkResolution | undefined {
  const point = node.lifecycle;
  if (!hasValidLinkWindow(state)) return failNode('invalid-link-window', node.id, ['window']);
  if ('opens' in point && (state.window?.id === point.opens.id
    || state.history?.some(entry => entry.windowId === point.opens.id))) {
    return failNode('window-mismatch', node.id, ['lifecycle', 'opens']);
  }
  switch (point.kind) {
    case 'activate': return checkActivation(state, node, point);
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
