import type { JudgmentStatus } from '../../src/core';

export type ConditionKind = 'satisfied' | 'disproved' | 'undecidable' | 'can' | 'cannot';
export type ManualReviewStatus = 'automatic' | 'unrecorded' | 'not-verifiable' | 'now-verifiable';

/** 判定と診断の値を識別する、関数名に依存しない型の境界。 */
export type VerdictPayload =
  | { code: string; reason: string }
  | { ok: false; diagnostic: unknown }
  | { status: JudgmentStatus }
  | { kind: ConditionKind }
  | { nodeId: string; status: ManualReviewStatus }
  | { committedAt: string; status: ManualReviewStatus };
