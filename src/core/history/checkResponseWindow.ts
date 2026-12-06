import type { Catalog } from '../catalog/definitions';
import type { NodeId, Player } from '../identifiers';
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
  orderedLink?: ChainLink, evaluator = CURRENT_EVALUATOR_VERSION) {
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
