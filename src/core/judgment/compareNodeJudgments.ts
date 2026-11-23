import { matchesRecord } from '../decoding/recordEquality';
import type { ClauseOutcome, EvaluationVersions, ExecutableNode } from '../history/history';
import type { Judgment } from './judgment';

/** 判定と、その一手で確定した節・操作・回数・登場時の効果をまとめる。 */
export interface JudgedOutcome {
  judgment: Judgment;
  versions: EvaluationVersions;
  /** 旧形式で確定の成否を区別できない場合、節には保存された操作をそのまま示す。 */
  operationsApplied?: boolean;
  clauses: readonly ClauseOutcome[];
  usageTransitions: ExecutableNode['usageTransitions'];
  fieldEntries: NonNullable<ExecutableNode['fieldEntries']>;
}

/** 失敗した一手の操作はどれも確定しない。 */
export function getJudgedOutcome(node: ExecutableNode, judgment: Judgment, applied?: boolean) {
  return { judgment, versions: node.versions, operationsApplied: applied,
    clauses: applied === false ? [] : node.clauses,
    usageTransitions: applied === false ? [] : node.usageTransitions,
    fieldEntries: applied === false ? [] : node.fieldEntries ?? [] } satisfies JudgedOutcome;
}

function getFinding(judgment: Judgment) {
  const { code, clauseKey, detail, factKey } = judgment.finding;
  return { status: judgment.status, scope: judgment.scope, code, clauseKey, detail, factKey };
}

/** 効果参照の版をそろえた結果を比較し、理由の言い換えだけを分けて返す。 */
export function compareNodeJudgments(before: JudgedOutcome, after: JudgedOutcome) {
  if (!matchesRecord(getFinding(before.judgment), getFinding(after.judgment))) return 'changed';
  if (before.operationsApplied !== undefined
    && before.operationsApplied !== after.operationsApplied) {
    return 'changed';
  }
  const canCompareOperations = before.operationsApplied !== undefined || after.operationsApplied;
  if (canCompareOperations) {
    const clauses = (rows: readonly ClauseOutcome[]) => rows.map(({ reason, ...row }) => row);
    if (!matchesRecord(clauses(before.clauses), clauses(after.clauses))
      || !matchesRecord(before.usageTransitions, after.usageTransitions)
      || !matchesRecord(before.fieldEntries, after.fieldEntries)) return 'changed';
    if (before.clauses.some((row, i) => row.reason !== undefined
      && row.reason !== after.clauses[i].reason)) return 'wording-only';
  }
  return before.judgment.finding.reason === after.judgment.finding.reason
    ? 'unchanged' : 'wording-only';
}
