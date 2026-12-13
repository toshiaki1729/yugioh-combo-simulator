import type { Catalog } from '../catalog/definitions';
import type { NodeId, Player } from '../identifiers';
import { findEffectDefinition } from '../operations/effectPlacement';
import { failOperation } from '../operations/operationMessages';
import { checkRestrictions } from '../operations/restrictions';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { matchesLocation } from '../state/locations';
import { checkRecordedReferences } from '../state/recordedSelection';
import type { ChainLink, OrderedTrigger, ResponseWindow } from './chain';
import { hasValidLinkWindow } from './checkLinkWindow';
import { failNode } from './historyMessages';
import { getHypotheticalHandCard } from './applyPremises';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from './history';

/** 順序指定した誘発の後、リンクには発動者の相手、それ以外ではターンプレイヤーが先に応答する。 */
export function getFirstResponsePlayer(state: GameState): Player {
  const previous = state.chain?.links.at(-1)?.link.actor;
  if (!previous) return state.turnPlayer;
  return previous === 'self' ? 'opponent' : 'self';
}

/** チェーンの処理後に相手の枝を選ぶ操作には、自分が先に発動しない選択を含める。 */
export function recordResponsePriority(state: GameState, window: ResponseWindow, actor: Player) {
  if (window.kind !== 'afterChain' || window.turnPlayerYielded !== undefined
    || state.pendingTriggers.length) return window;
  if (state.window?.kind === 'afterChain' && state.window.turnPlayerYielded !== undefined) {
    return { ...window, turnPlayerYielded: state.window.turnPlayerYielded };
  }
  if (actor === state.turnPlayer) return window;
  return { ...window, turnPlayerYielded: true };
}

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

/** 誘発順の先頭に指定された効果と登場を照合する。 */
export function matchesTrigger(link: ChainLink, trigger: OrderedTrigger) {
  const { source, effect } = trigger;
  return !link.effect.kind && link.source.instanceId === source.instanceId
    && matchesLocation(link.source.location, source.location)
    && link.effect.konamiId === effect.konamiId && link.effect.effectKey === effect.effectKey
    && link.effect.domain === effect.domain && link.effect.revision === effect.revision
    && link.effect.printedLabel === effect.printedLabel;
}

/** 指定した窓での手札からの応答を調べる。確定時は実際の発動元と誘発順を使う。 */
export function checkResponseWindow(state: GameState, window: ResponseWindow, player: Player,
  catalog: Catalog, source?: LocatedCard, nodeId: NodeId = 'node:response-query',
  orderedLink?: ChainLink, evaluator = CURRENT_EVALUATOR_VERSION,
  domain = orderedLink?.effect.domain) {
  if (!hasValidLinkWindow(state)) return failNode('invalid-link-window', nodeId, ['window']);
  if (!matchesWindow(state.window, window)) {
    return failNode('window-mismatch', nodeId, ['lifecycle', 'respondsTo']);
  }
  if (state.players.self.lifePoints === 0 || state.players.opponent.lifePoints === 0) {
    return failOperation('duel-ended', nodeId);
  }
  const next = state.pendingTriggers[0];
  if (next && (!orderedLink || !matchesTrigger(orderedLink, next))) {
    return failNode('trigger-order-invalid', nodeId, ['lifecycle', 'link']);
  }
  if (!next && window.kind === 'afterChain' && state.window?.kind === 'afterChain') {
    const isAfterYield = player !== getFirstResponsePlayer(state);
    const decisions = [state.window.turnPlayerYielded, window.turnPlayerYielded];
    if (decisions.some(yielded => yielded !== undefined && yielded !== isAfterYield)) {
      return failNode('response-priority-required', nodeId, ['lifecycle', 'respondsTo'],
        source?.instanceId);
    }
  }
  if (window.kind === 'link' && (domain === 'monster' || domain === 'granted')) {
    const previous = state.chain!.links.at(-1)!.link;
    const definition = findEffectDefinition(catalog, previous.effect);
    if (definition?.timing.forbidsMonsterResponses) {
      return failNode('monster-response-forbidden', nodeId, ['lifecycle', 'respondsTo'],
        previous.source.instanceId);
    }
  }
  if (source && isEvaluatorAtLeast(evaluator, '7')) {
    const unresolved = checkRecordedReferences(state, [source.instanceId], ['source']);
    if (unresolved) return unresolved;
  }
  if (!state.restrictions.length) return;
  if (source) return checkRestrictions(state, catalog, player, source, 'activate', evaluator);
  const card = getHypotheticalHandCard(state, player, { kind: 'anonymous', attributes: {} });
  const board = { ...state, cards: [...state.cards, { ...card, knownTo: [player] }] };
  const issue = checkRestrictions(board, catalog, player, card, 'activate', evaluator);
  // カードの種類で変わる制約は、応答の機会を残し、個別の発動時に調べる。
  if (issue?.status !== '情報不足') return issue;
}
