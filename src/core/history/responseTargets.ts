import type { Catalog, EffectClause, Selector } from '../catalog/definitions';
import { countRecordedMatches } from '../state/recordedSelectorCount';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import { CURRENT_EVALUATOR_VERSION } from './history';
import { getActivationSource, getRespondedLink } from './responseBinding';
import { failResponse } from './responseMessages';

function canChangeTargetZone(clause: EffectClause, selector: Selector, link: ChainLink,
  state: GameState) {
  if (clause.capability !== 'supported') return true;
  const { action } = clause;
  if (action.kind === 'choose' || action.kind === 'payLifePoints') return false;
  if (action.kind !== 'move' || selector.relation || selector.forEffectNegation) return true;
  const changesOrigin = action.selector.zones.some(zone => selector.zones.includes(zone))
    && (selector.side === 'either' || action.selector.side === 'either'
      || selector.side === action.selector.side);
  const owner = state.cards.find(card => card.instanceId === link.source.instanceId)?.owner;
  return changesOrigin || (selector.zones.includes(action.to)
    && !(action.to === 'graveyard' && action.selector.relation === 'effectSource'
      && action.selector.zones.every(zone => zone === 'hand') && selector.side === 'other'
      && owner === link.actor));
}

/** 必須の対象が支払い方によらず足りないと、選択を試す前に確認する。 */
export function findMissingRequiredTarget(state: GameState, rows: readonly EffectClause[],
  link: ChainLink, catalog: Catalog) {
  for (const [index, row] of rows.entries()) {
    if (!row.isMandatory || row.whenOption || row.requiresApplied || row.subjectChoice) continue;
    for (const choice of row.choices) {
      if (choice.kind !== 'targets' || !choice.minimum) continue;
      const selector = { ...choice.selector, forTarget: true };
      const earlierCanMove = rows.slice(0, index).some(clause =>
        canChangeTargetZone(clause, selector, link, state));
      if (earlierCanMove) continue;
      const result = countRecordedMatches(state, catalog, selector, choice.minimum, {
        actor: link.actor, source: link.source, evaluator: CURRENT_EVALUATOR_VERSION,
        triggerSource: getActivationSource(state, getRespondedLink(state, link)) ?? null,
      });
      if (result.kind === 'short') {
        return failResponse('activation-target-missing', choice.key);
      }
    }
  }
}
