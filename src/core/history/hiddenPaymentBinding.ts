import type { Catalog } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import type { Judgment } from '../judgment/judgment';
import { findEffectDefinition } from '../operations/effectPlacement';
import { failUnknownFact, type OperationFailure } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import { getDeckSelectionIdentity } from '../state/confirmDeckSelection';
import { getConcealedSlotIdentity } from '../state/copyAlternatives';
import { listPaymentIdentityBoards, projectResponseKnowledge } from './responseKnowledge';
import type { ExecutableNode } from './history';

type Trial = OperationFailure | { ok: true; judgment?: Judgment };

/** 支払い前に選ぶ側から区別できなかったカードの属性を返す。 */
export function getUnrevealedPaymentIdentity(state: GameState, actor: Player, id: InstanceId) {
  const card = state.cards.find(row => row.instanceId === id);
  if (!card) return;
  const identity = getConcealedSlotIdentity(state, actor, card)
    ?? getDeckSelectionIdentity(state, id, actor);
  if (identity.kind !== 'unresolved') return;
  const possible = new Set((state.identitySources ?? state.cards).filter(row =>
    identity.candidates.includes(row.instanceId)).map(row => JSON.stringify(row.identity)));
  if (possible.size > 1) return identity;
}

/** 支払いで初めて分かる名前を使って、別の対象を発動時に選ばない。 */
export function checkHiddenPaymentBinding(state: GameState, node: ExecutableNode, catalog: Catalog,
  recorded: Trial, run: (board: GameState) => Trial) {
  if (node.lifecycle.kind !== 'activate') return;
  const link = node.lifecycle.link;
  const effect = findEffectDefinition(catalog, link.effect);
  if (!effect || !node.clauses.some(clause => clause.choices.some(choice => 'cards' in choice))) {
    return;
  }
  const payments = node.clauses.flatMap(clause => clause.operations.flatMap(operation =>
    operation.kind === 'move' && operation.cause === 'cost'
      && getUnrevealedPaymentIdentity(state, link.actor, operation.card.instanceId)
      ? [operation.card] : []));
  if (!payments.length) return;
  const valid = (trial: Trial) => trial.ok && trial.judgment?.status === '合法';
  const isRecordedLegal = valid(recorded);
  const joint = listPaymentIdentityBoards(state, link.actor, payments);
  let differs = false;
  let next = joint.next();
  if (next.done) {
    differs = isRecordedLegal && !valid(run(projectResponseKnowledge(state, link.actor, effect)));
  } else {
    for (; !next.done; next = joint.next()) {
      if (valid(run(next.value)) !== isRecordedLegal) {
        differs = true;
        break;
      }
    }
  }
  if (differs) return failUnknownFact(payments[0].instanceId, 'conditionCards', ['clauses']);
}
