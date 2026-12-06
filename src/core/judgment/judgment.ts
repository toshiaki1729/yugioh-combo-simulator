import type { InstanceId, NodeId, Player } from '../identifiers';

/** 訂正理由の手と回数を、現在の手順から求めるための位置。 */
export interface DrawCorrectionReference {
  nodeId: NodeId;
  index: number;
  player: Player;
}

/** 記録の整合性と区別して表示する判定。 */
export type JudgmentStatus =
  | '合法' | '条件を満たさない' | '情報不足' | '自動判定未対応' | 'ルール上不可能';

/** 表示文を変えても、同じ箇所の同じ失敗として照合できる。 */
export interface Diagnostic {
  code: string;
  reason: string;
  detail?: string;
  factKey?: string;
  unnamedCardIds?: readonly InstanceId[];
  drawCorrection?: DrawCorrectionReference;
  path: readonly (string | number)[];
  nodeId?: NodeId;
  clauseKey?: string;
}

/** 検査した範囲と根拠を、当時の結果と再判定の双方に残す。 */
export interface Judgment {
  status: JudgmentStatus;
  origin: 'recorded' | 'recomputed' | 'manual';
  scope: 'move' | 'clause' | 'condition' | 'invariant';
  finding: Diagnostic;
  evidenceIds: readonly string[];
}
