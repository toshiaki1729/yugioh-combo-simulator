import type { LinkId, NodeId } from '../identifiers';
import type { ClauseOutcome } from '../history/history';
import { CURRENT_EVALUATOR_VERSION, usesResponseRules } from '../history/history';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, sharesSlot } from '../state/locations';
import { failOperation } from './operationMessages';
import { getLocatedOperands, type RecordedOperation } from './operations';

/** カードの発動に使った登場だけを、チェーン終了時の処理に加える。 */
export function applyLinkNegation(state: GameState, linkId: LinkId,
  status: 'effectNegated' | 'activationNegated', nodeId?: NodeId,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const chain = state.chain;
  const target = chain?.links.find(entry => entry.link.id === linkId);
  if (!chain || target?.status !== 'pending') {
    return failOperation('pending-link-missing', linkId, ['linkId']);
  }
  const placement = target.activationPlacement;
  const { source, effect } = target.link;
  const isCard = source.location.zone === 'hand' || (isField(source.location)
    && source.location.face === 'down');
  const requiresDisposal = status === 'activationNegated' && usesResponseRules(evaluator)
    && isCard && (placement?.zone === 'spellTrap' || placement?.zone === 'fieldSpell')
    && (!effect.kind || (effect.domain === 'spellTrap' && effect.activation !== 'effect'));
  const disposal = requiresDisposal && { disposalNode: nodeId ?? null,
    cleanupSource: { instanceId: source.instanceId, occurrenceId: placement.occurrenceId } };
  state.chain = { ...chain, links: chain.links.map(entry => entry === target
    ? { ...entry, status, ...disposal } : entry) };
}

/** 置き直された別の登場には、前の発動に対する無効を持ち越さない。 */
export function findPendingDisposal(state: GameState, card: LocatedCard) {
  const location = card.location;
  if (!isField(location)) return;
  return state.chain?.links.find(entry => entry.disposalNode !== undefined
    && entry.cleanupSource?.instanceId === card.instanceId
    && entry.cleanupSource.occurrenceId === location.occurrenceId);
}

function permitsDisposition(operation: RecordedOperation, isNegator: boolean,
  isChainClose: boolean) {
  if (operation.kind !== 'move') return false;
  const { reason, cause, to, card } = operation;
  if (isChainClose && cause === 'rule') return reason === 'send' && to.zone === 'graveyard';
  if (!isNegator || cause !== 'effect') return false;
  if (reason === 'destroy') return to.zone === 'graveyard';
  if (reason === 'banish') return to.zone === 'banished';
  const from = card.location;
  return reason === 'place' && isField(from) && from.position !== 'pendulum'
    && isField(to) && to.face === 'down' && sharesSlot(from, to);
}

/** 同じ枠に残る間も、通常の場の操作や下位リンクによる処分は受けない。 */
export function checkDisposalOperation(state: GameState, operation: RecordedOperation,
  _evaluator: string, nodeId?: NodeId, phase?: ClauseOutcome['phase']) {
  if (!state.chain?.links.some(entry => entry.disposalNode !== undefined)) return;
  const isChainClose = phase === 'chainClose'
    && state.chain.links.every(row => row.status === 'resolved');
  for (const card of getLocatedOperands(operation)) {
    const pending = findPendingDisposal(state, card);
    if (pending && !permitsDisposition(operation, pending.disposalNode === nodeId, isChainClose)) {
      return failOperation('negated-card-disposal', card.instanceId);
    }
  }
}
