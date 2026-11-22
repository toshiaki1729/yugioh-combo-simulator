import type { Catalog, MoveCause, MoveReason } from '../catalog/definitions';
import type { CardInstance, LocatedCard, Location } from '../state/cards';
import { extraDeckTypes, readCardProperties } from '../state/cardProperties';
import { isField } from '../state/locations';
import { failOperation } from './operationMessages';
import type { RecordedOperation } from './operations';

type Replacement = Extract<RecordedOperation, { kind: 'move' }>['replacedBy'];

function permitsMove(reason: MoveReason, from: Location, to: Location, cause?: MoveCause): boolean {
  const isGraveDestination = to.zone === 'graveyard' || to.zone === 'extra';
  switch (reason) {
    case 'discard': return from.zone === 'hand' && to.zone === 'graveyard';
    case 'release': return (isField(from) || from.zone === 'hand') && isGraveDestination;
    case 'destroy': return (isField(from) || ['hand', 'deck', 'extra'].includes(from.zone))
      && isGraveDestination;
    case 'send': return to.zone === 'graveyard' || (to.zone === 'extra' && to.face === 'up');
    case 'material':
      return ['graveyard', 'extra', 'material', 'deck', 'banished'].includes(to.zone);
    case 'addToHand': return to.zone === 'hand';
    case 'banish': return to.zone === 'banished' && from.zone !== 'banished';
    case 'place':
      if (to.zone === 'extra') return cause === 'effect' && to.face === 'up';
      if (to.zone === 'monster' || to.zone === 'extraMonster') {
        return from.zone === 'monster' || from.zone === 'extraMonster';
      }
      return to.zone === 'spellTrap' || to.zone === 'fieldSpell' || to.zone === 'deck';
    case 'return': return ['hand', 'deck', 'extra'].includes(to.zone)
      || (from.zone === 'banished' && (isField(to) || to.zone === 'graveyard'));
  }
}

/** 移動の理由と具体的な移動先を照合し、行き先を変える共通ルールも確認する。 */
export function checkMoveRules(
  card: LocatedCard & Pick<CardInstance, 'identity'>, to: Location, reason: MoveReason,
  catalog: Catalog,
  cause?: MoveCause, replacedBy?: Replacement,
) {
  const from = card.location;
  if (replacedBy) {
    if (reason !== 'discard' || from.zone !== 'hand' || to.zone !== 'banished') {
      return failOperation('move-action-invalid', card.instanceId);
    }
    const id = replacedBy.evidenceId;
    if (!id.trim() || !catalog.evidence.some(entry => entry.id === id)) {
      return failOperation('replacement-evidence-missing', card.instanceId,
        ['replacedBy', 'evidenceId']);
    }
    return;
  }
  if (!permitsMove(reason, from, to, cause)) {
    return failOperation('move-action-invalid', card.instanceId);
  }
  const traits = readCardProperties(card.identity, catalog);
  const isScale = to.zone === 'spellTrap' && to.position === 'pendulum';
  if (isScale || (reason === 'place' && to.zone === 'extra')) {
    const isPendulum = traits.hasType('pendulum');
    if (isPendulum === undefined) return failOperation('pendulum-type-unknown', card.instanceId);
    if (!isPendulum) {
      const code = isScale ? 'pendulum-scale-type-invalid' : 'extra-deck-destination-invalid';
      return failOperation(code, card.instanceId);
    }
    return;
  }
  if (to.zone === 'hand' || to.zone === 'deck' || (to.zone === 'extra' && reason === 'return')) {
    // 手札とメインデッキにある個体は、元々エクストラデッキのモンスターではない。
    const isMainOrigin = from.zone === 'hand' || from.zone === 'deck';
    const isExtra = isMainOrigin ? false : traits.hasType(...extraDeckTypes);
    if (isExtra === undefined) return failOperation('extra-deck-type-unknown', card.instanceId);
    if (isExtra !== (to.zone === 'extra') || (to.zone === 'extra' && to.face !== 'down')) {
      return failOperation('return-destination-invalid', card.instanceId);
    }
    return;
  }
  if (to.zone !== 'extra' && !(to.zone === 'graveyard' && isField(from))) return;
  if (to.zone === 'extra' && reason === 'material' && to.face === 'down') {
    const isExtra = traits.hasType(...extraDeckTypes);
    if (isExtra === true) return;
    if (isExtra === undefined) return failOperation('extra-deck-type-unknown', card.instanceId);
  }
  if (!isField(from)) return failOperation('extra-deck-destination-invalid', card.instanceId);
  const isPendulum = traits.hasType('pendulum');
  if (isPendulum === undefined) return failOperation('pendulum-type-unknown', card.instanceId);
  if (isPendulum && !(to.zone === 'extra' && to.face === 'up')) {
    return failOperation('pendulum-must-enter-extra', card.instanceId);
  }
  if (!isPendulum && to.zone === 'extra') {
    return failOperation('extra-deck-destination-invalid', card.instanceId);
  }
}
