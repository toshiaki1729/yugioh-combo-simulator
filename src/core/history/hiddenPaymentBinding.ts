import type { InstanceId, Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import { getDeckSelectionIdentity } from '../state/confirmDeckSelection';

/** ???????????????????????????? */
export function getUnrevealedPaymentIdentity(state: GameState, actor: Player, id: InstanceId) {
  const identity = getDeckSelectionIdentity(state, id, actor);
  if (identity.kind === 'unresolved') return identity;
}
