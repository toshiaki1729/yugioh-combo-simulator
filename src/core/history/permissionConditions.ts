import type { Catalog, Condition } from '../catalog/definitions';
import { checkSelector } from '../judgment/checkSelector';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { OperationFailure } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import type { ExecutableNode } from './history';
import { failNode } from './historyMessages';

type Verdict = true | OperationFailure;

function combineConditions(kind: 'all' | 'any', results: Verdict[], unmet: OperationFailure) {
  const failures = results.filter(value => value !== true);
  const negative = failures.find(issue => issue.status === '条件を満たさない');
  if (kind === 'all' && negative) return negative;
  if (kind === 'any' && failures.length !== results.length) return true;
  const uncertain = failures.find(issue => issue.status === '情報不足')
    ?? failures.find(issue => issue.status === '自動判定未対応');
  if (uncertain) return uncertain;
  return kind === 'all' ? true : unmet;
}

/** 発動前の盤面で許可元の条件を照合する。未記録の相手の手札やデッキは空とみなさない。 */
export function checkPermissionConditions(state: GameState, node: ExecutableNode,
  provider: ChainLink | undefined, catalog: Catalog) {
  if (node.lifecycle.kind !== 'activate' || !provider) return;
  const definition = findEffectDefinition(catalog, provider.effect);
  if (!definition?.conditions.length) return;
  const path = ['lifecycle', 'link', 'handActivationPermission', 'effect'];
  const unmet = failNode('permission-condition-unmet', node.id, path);
  const actor = provider.actor, source = provider.source;

  function evaluate(condition: Condition): Verdict {
    if (condition.kind === 'all' || condition.kind === 'any') {
      return combineConditions(condition.kind, condition.conditions.map(evaluate), unmet);
    }
    if (condition.kind !== 'present' && condition.kind !== 'absent') {
      return failNode('permission-condition-manual', node.id, path);
    }
    const { selector } = condition;
    const checks = state.cards.map(card => checkSelector(state, selector, card, catalog,
      actor, source));
    const minimum = condition.kind === 'present' ? condition.minimum : 1;
    const count = checks.filter(issue => !issue).length;
    if (count >= minimum) return condition.kind === 'present' ? true : unmet;
    const unknowns = checks.filter(issue => issue?.status === '情報不足');
    if (count + unknowns.length >= minimum && unknowns[0]) {
      const issue = unknowns[0];
      return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: node.id,
        path: [...path, 'conditions', ...issue.diagnostic.path] } };
    }
    const sides = (['self', 'opponent'] as const).filter(player => selector.side === 'either'
      || (player === actor) === (selector.side === 'actor'));
    const hidden = selector.zones.find(zone => sides.some(player => {
      const registration = state.players[player].registeredDeck;
      if (zone === 'extra' && selector.face === 'up') return false;
      if (zone === 'extra' || zone === 'side') return registration?.registration !== 'full';
      return !registration && (zone === 'deck' || zone === 'hand');
    }));
    if (hidden && selector.relation !== 'effectSource' && selector.relation !== 'itsMaterial') {
      return failNode('permission-zone-unknown', node.id, path, hidden);
    }
    return condition.kind === 'absent' ? true : unmet;
  }

  const verdict = combineConditions('all', definition.conditions.map(evaluate), unmet);
  if (verdict !== true) return verdict;
}
