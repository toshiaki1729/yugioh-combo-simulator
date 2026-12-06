import type { Catalog } from '../catalog/definitions';
import type { ClauseOutcome } from '../history/history';
import { isEvaluatorAtLeast } from '../history/history';
import type { Player } from '../identifiers';
import { getKnownSpellTrapSetZone, readCardProperties } from '../state/cardProperties';
import type { GameState } from '../state/gameState';
import { observeInstances } from './deckObservations';
import { failOperation } from './operationMessages';
import type { RecordedOperation } from './operations';

/** 通常のセットで公開されるカードの種類だけを、両者の配置候補に反映する。 */
export function observeOrdinarySet(state: GameState,
  operation: Extract<RecordedOperation, { kind: 'move' }>, catalog: Catalog,
  actor: Player, evaluator: string, phase?: ClauseOutcome['phase']) {
  const { card: source, to } = operation;
  if (!isEvaluatorAtLeast(evaluator, '7') || phase !== 'procedure'
    || operation.cause !== 'rule' || operation.reason !== 'place'
    || source.location.zone !== 'hand' || source.location.player !== actor
    || (to.zone !== 'spellTrap' && to.zone !== 'fieldSpell')
    || to.face !== 'down' || to.controller !== actor) return;
  const card = state.cards.find(row => row.instanceId === source.instanceId);
  if (!card || readCardProperties(card.identity, catalog).isMonster !== false) return;
  const candidates = (state.identitySources ?? state.cards).filter(({ identity }) => {
    const zone = getKnownSpellTrapSetZone(identity, catalog);
    if (zone !== undefined) return zone === to.zone;
    return readCardProperties(identity, catalog).isMonster !== true;
  }).map(row => row.instanceId);
  if (!observeInstances(state, card, candidates, ['self', 'opponent'], evaluator)) {
    return failOperation('observation-invalid', card.instanceId);
  }
}
