import type { InstanceId } from '../identifiers';
import type { ClauseAction, EffectClause } from '../catalog/definitions';
import type { ClauseOutcome } from './history';

interface DeckRemoval {
  removed: InstanceId[];
  addedToHand: InstanceId[];
}

/** 失敗と記録された節でも、選んだカードが実際にデッキから出た分を数える。 */
export function getDeckRemoval(clause: ClauseOutcome): DeckRemoval | undefined {
  const removed: InstanceId[] = [];
  const addedToHand: InstanceId[] = [];
  for (const op of clause.operations) {
    if (op.kind !== 'move' && op.kind !== 'summon' && op.kind !== 'attach') continue;
    if (op.card.location.zone !== 'deck' || (op.kind === 'move' && op.to.zone === 'deck')) continue;
    removed.push(op.card.instanceId);
    if (op.kind === 'move' && op.reason === 'addToHand' && op.to.zone === 'hand') {
      addedToHand.push(op.card.instanceId);
    }
  }
  if (removed.length) return { removed, addedToHand };
}

/** シャッフルはデッキから出た個体、公開は手札に加えた個体に結び付ける。 */
export function getFollowupCards(action?: ClauseAction, removal?: DeckRemoval) {
  if (action?.kind === 'shuffle') return removal?.removed;
  if (action?.kind === 'reveal' && removal?.addedToHand.length) return removal.addedToHand;
}

/** 効果の不発と、成立後に必ず行うルール処理を区別する。 */
export function canRecordFailure(entry: EffectClause, isLegacyReplay: boolean) {
  if (entry.capability === 'unsupported') return true;
  const action = entry.action;
  if (isLegacyReplay) return action.kind !== 'restrict';
  if (action.kind === 'shuffle') return !action.ruleDeck && !entry.isMandatory;
  if (action.kind === 'reveal') return !action.recipient;
  return action.kind !== 'restrict';
}
