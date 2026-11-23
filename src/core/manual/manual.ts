import type { NodeId } from '../identifiers';
import type { ClausePhase, EffectReference } from '../catalog/definitions';

/** 確定時に自動判定できなかった節を、同じキーを持つ別の効果と区別する。 */
export interface ManualClause {
  effect: EffectReference;
  clauseKey: string;
  phase: ClausePhase;
}

/** 手動で確定した手の選択と根拠。各段階で行った操作はその節の結果に保存する。 */
export type ProcessingMode =
  | { mode: 'automatic' }
  | { mode: 'manual'; committedAt: NodeId; playerChoice: string; evidenceNote: string;
      evidenceIds: readonly string[]; remainingUnknowns: readonly string[];
      manualClauses?: readonly ManualClause[]; manualPermission?: EffectReference };
