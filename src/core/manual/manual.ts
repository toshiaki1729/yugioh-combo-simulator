import type { NodeId } from '../identifiers';

/** 手動で確定した手の選択と根拠。各段階で行った操作はその節の結果に保存する。 */
export type ProcessingMode =
  | { mode: 'automatic' }
  | { mode: 'manual'; committedAt: NodeId; playerChoice: string; evidenceNote: string;
      evidenceIds: readonly string[]; remainingUnknowns: readonly string[] };
