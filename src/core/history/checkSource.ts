import type { NodeId, Player } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import { selectLocatedInstance } from '../operations/deckObservations';
import { failOperation } from '../operations/operationMessages';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, matchesLocation } from '../state/locations';
import { failNode } from './historyMessages';

/** 発動元・付与元・誘発した個体を、参照した時点の盤面で照合する。 */
export function checkSource(state: GameState, source: LocatedCard, nodeId: NodeId,
  path: Diagnostic['path'], viewers: readonly Player[], actor?: Player) {
  const { instanceId, location } = source;
  const failure = location.zone === 'side' ? failOperation('side-deck-in-duel', instanceId)
    : selectLocatedInstance(state, source, viewers);
  if (failure) return { ...failure, diagnostic: { ...failure.diagnostic, nodeId, path } };
  const card = state.cards.find(entry => entry.instanceId === instanceId);
  let controller = card?.owner;
  if (isField(location)) controller = location.controller;
  else if ('player' in location) controller = location.player;
  if (!card || !matchesLocation(card.location, location) || (actor && controller !== actor)) {
    return failNode('source-mismatch', nodeId, path, instanceId);
  }
}
