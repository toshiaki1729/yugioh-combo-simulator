import type { ChainLink } from '../history/chain';
import type { ClauseOutcome } from '../history/history';
import type { GameState } from '../state/gameState';

type Operation = ClauseOutcome['operations'][number];
type Move = Extract<Operation, { kind: 'move' }>;

function isFieldActivation(link: ChainLink, placement?: Operation) {
  const { actor, source } = link;
  return source.location.zone === 'hand' && source.location.player === actor
    && placement?.kind === 'move' && placement.cause === 'rule' && placement.reason === 'place'
    && placement.card.instanceId === source.instanceId && placement.card.location.zone === 'hand'
    && placement.card.location.player === actor && placement.to.zone === 'fieldSpell'
    && placement.to.face === 'up' && placement.to.player === actor
    && placement.to.controller === actor;
}

/** 発動側のフィールドゾーンにあるカードは、表裏を問わず先に墓地へ送る。 */
export function buildActivationPlacement(state: GameState, link: ChainLink, placement: Move):
  Move[] {
  if (!isFieldActivation(link, placement)) return [placement];
  const old = state.cards.find(card => card.location.zone === 'fieldSpell'
    && card.location.player === link.actor);
  if (!old?.owner) return [placement];
  return [{ kind: 'move', cause: 'rule', reason: 'send',
    card: { instanceId: old.instanceId, location: old.location },
    to: { zone: 'graveyard', player: old.owner } }, placement];
}

/** 節のうち、発動元の配置に伴うルール上の移動だけを効果の処理と区別する。 */
export function findFieldSpellReplacement(link: ChainLink, operations: readonly Operation[]) {
  for (const [index, move] of operations.entries()) {
    if (move.kind === 'move' && move.reason === 'send' && move.cause === 'rule'
      && move.to.zone === 'graveyard' && move.card.location.zone === 'fieldSpell'
      && move.card.location.player === link.actor && move.card.instanceId !== link.source.instanceId
      && isFieldActivation(link, operations[index + 1])) return move;
  }
}
