import type { ClauseAction, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import { getActiveRestrictions, recordRestrictionChecks } from './restrictions';

/** ドローも手札への移動も、発動した側と手札に加える側を区別する。 */
export function getHandRecipient(actor: Player, action: ClauseAction) {
  if (action.kind !== 'draw' && !(action.kind === 'move' && action.to === 'hand')) return;
  const side = action.kind === 'draw' ? action.recipient : action.destinationSide;
  if (side !== 'other') return actor;
  return actor === 'self' ? 'opponent' : 'self';
}

/** 制約を受ける側から見た範囲を、効果を発動した側から見た範囲に直す。 */
export function getActionSide(side: Selector['side'], player: Player, actor: Player) {
  if (player === actor || side === 'either') return side;
  return side === 'actor' ? 'other' : 'actor';
}

/** デッキからの追加を一律に禁じる場合は、カードを選ぶ前に処理を止める。 */
export function isAdditionProhibited(state: GameState, actor: Player, action: ClauseAction) {
  const recipient = getHandRecipient(actor, action);
  if (!recipient) return false;
  if (action.kind !== 'draw' && !(action.kind === 'move' && action.reason === 'addToHand'
    && action.selector.zones.length === 1 && action.selector.zones[0] === 'deck')) return false;
  const from = action.kind === 'draw' ? action.recipient ?? 'actor' : action.selector.side;
  const blocked = getActiveRestrictions(state).filter(({ definition, player }) => {
    if (definition.action !== 'move' || !definition.to || player !== recipient
      || definition.exceptAny?.length) return false;
    const { zones, side, ...conditions } = definition.forbidden;
    if (side !== 'either' && getActionSide(side, player, actor) !== from) return false;
    return zones.includes('deck') && !Object.keys(conditions).length;
  });
  return recordRestrictionChecks(state, blocked).length > 0;
}
