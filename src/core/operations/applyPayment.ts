import { isEvaluatorAtLeast } from '../history/history';
import type { GameState } from '../state/gameState';
import type { RecordedOperation } from './operations';
import { failOperation } from './operationMessages';

/** LP の発動コストを、記録した支払額と残りの LP で照合する。 */
export function applyPayment(state: GameState,
  operation: Extract<RecordedOperation, { kind: 'payLifePoints' }>, evaluator: string,
  isActivationCost: boolean) {
  const { player, amount } = operation;
  const payer = state.players[player];
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > payer.lifePoints) {
    const detail = `${amount} / ${payer.lifePoints}`;
    const issue = failOperation('life-point-payment-invalid', detail, ['amount']);
    if (isActivationCost && isEvaluatorAtLeast(evaluator, '7')
      && Number.isSafeInteger(amount) && amount > 0) {
      return { ...issue, status: '条件を満たさない' } as const;
    }
    return issue;
  }
  state.players[player] = { ...payer, lifePoints: payer.lifePoints - amount };
}

