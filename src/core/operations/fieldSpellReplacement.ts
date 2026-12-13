import type { ChainLink } from '../history/chain';
import type { ClauseOutcome } from '../history/history';
import type { GameState } from '../state/gameState';
import type { Player } from '../identifiers';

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
  return buildFieldSpellPlacement(state, placement);
}

/** 配置するカードとは別に、同じフィールドゾーンにあったカードを墓地に送る。 */
export function buildFieldSpellPlacement(state: GameState, placement: Move): Move[] {
  const old = getReplacedFieldSpell(state, placement);
  if (!old?.owner) return [placement];
  return [{ kind: 'move', cause: 'rule', reason: 'send',
    card: { instanceId: old.instanceId, location: old.location },
    to: { zone: 'graveyard', player: old.owner } }, placement];
}

/** 配置先のフィールドゾーンから離れる個体を調べる。 */
export function getReplacedFieldSpell(state: GameState, { to, card }: Move) {
  if (to.zone !== 'fieldSpell') return;
  const occupant = getFieldSpellOccupant(state, to.player);
  if (occupant?.instanceId !== card.instanceId) return occupant;
}

/** 指定した側のフィールドゾーンの個体を、表示にかかわらず返す。 */
export function getFieldSpellOccupant(state: GameState, player: Player) {
  return state.cards.find(row => row.location.zone === 'fieldSpell'
    && row.location.player === player);
}

/** 節のうち、発動元の配置に伴うルール上の移動だけを効果の処理と区別する。 */
export function findFieldSpellReplacement(link: ChainLink, operations: readonly Operation[]) {
  return findReplacement(operations, placement => isFieldActivation(link, placement));
}

/** 解決中の配置に付随するルール上の移動を識別する。 */
export function findResolutionFieldSpellReplacement(operations: readonly Operation[]) {
  return findReplacement(operations, placement => placement.cause === 'effect'
    && placement.reason === 'place');
}

function findReplacement(operations: readonly Operation[], accepts: (placement: Move) => boolean) {
  for (const [index, move] of operations.entries()) {
    const placement = operations[index + 1];
    if (move.kind === 'move' && move.reason === 'send' && move.cause === 'rule'
      && move.to.zone === 'graveyard' && move.card.location.zone === 'fieldSpell'
      && placement?.kind === 'move' && placement.to.zone === 'fieldSpell'
      && move.card.location.player === placement.to.player
      && move.card.instanceId !== placement.card.instanceId && accepts(placement)) return move;
  }
}
