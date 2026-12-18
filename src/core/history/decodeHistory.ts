import { isPlayerDescribed } from '../manual/playerDescribed';
import { decodeFieldOccurrence } from '../state/decodeCards';
import { decodeEffectReference } from '../catalog/decodeDefinitions';
import {
  array, isObject, literals, nullable, object, optional, readBoolean, readCount, readString,
  uniqueArray, variants,
} from '../decoding/decoder';
import type { Decoder, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { branchId, handUse, instanceId, nodeId, occurrenceId, outcomePhase, phase, player, strings }
  from '../decoding/vocabulary';
import { branchKey } from '../archive/decodeIndex';
import { decodeJudgment } from '../judgment/decodeJudgment';
import { decodeProcessingMode } from '../manual/decodeProcessingMode';
import { decodeClauseOperation, decodeUsageTransition } from '../operations/decodeOperations';
import {
  decodeBaseline, decodeBranchPremise, decodeChoiceOrigin, decodeLanding, decodeMemoReference,
} from '../route/decodeRoute';
import { decodeLifecyclePoint, decodeRecordedChoice } from './decodeChain';
import type {
  ClauseOutcome, EvaluationVersions, ExecutableNode, HistoricalView, HistoryNode,
} from './history';

const unsuccessful = { code: readString, reason: readString };
/** 節の適用結果を読み、不適用や失敗ならその理由も確認する。 */
const decodeClauseOutcome: Decoder<ClauseOutcome> = variants('status', {
  clauseKey: readString, effect: optional(decodeEffectReference),
  phase: outcomePhase,
  choices: array(decodeRecordedChoice), operations: array(decodeClauseOperation),
}, { applied: { reason: optional(readString) }, skipped: unsuccessful, failed: unsuccessful });

/** 手順に保存された判定器・ルール・効果定義の版を読む。 */
const decodeEvaluationVersions: Decoder<EvaluationVersions> = object({
  rules: readString, evaluator: readString, definitions: array(decodeEffectReference),
});
/** 当時の閲覧用記録から独立して、実行用の手順を読む。 */
const readExecutable = object({
  id: nodeId, parentId: nullable(nodeId), actor: player, phase, lifecycle: decodeLifecyclePoint,
  revisionOf: optional(nodeId), choiceOrigin: optional(decodeChoiceOrigin),
  processing: decodeProcessingMode, versions: decodeEvaluationVersions,
  fieldEntryDefinitions: optional(array(decodeEffectReference)),
  fieldEntryOccurrences: optional(uniqueArray(object({ occurrenceId,
    definitionIndexes: uniqueArray(readCount, index => index) }), row => row.occurrenceId)),
  fieldEntries: optional(array(object({
    source: decodeFieldOccurrence, effect: decodeEffectReference,
    clauseKey: readString, capability: literals('restriction', 'unsupported') }))),
  premises: array(decodeBranchPremise),
  clauses: array(decodeClauseOutcome), usageTransitions: array(decodeUsageTransition),
  memo: array(decodeMemoReference),
});
const decodeExecutableNode: Decoder<ExecutableNode> = (input, path = []) => {
  const record = readExecutable(input, path);
  if (!record.ok || !isPlayerDescribed(record.value)) return record;
  const mode = record.value.processing;
  if (mode.mode !== 'manual') {
    return fail('invalid-choice', [...path, 'processing', 'mode'], 'manual');
  }
  for (const key of ['playerChoice', 'evidenceNote'] as const) {
    if (!mode[key].trim()) return fail('blank-description', [...path, 'processing', key]);
  }
  return record;
};
/** 現在のカタログを使わず、保存された判定と着地点を読む。 */
const decodeHistoricalView: Decoder<HistoricalView> = object({
  nodeId, versions: decodeEvaluationVersions, summary: readString, judgment: decodeJudgment,
  labels: strings, landing: optional(decodeLanding),
  alternateLanding: optional(decodeLanding),
  operationsApplied: optional(readBoolean),
  landingBranches: optional(uniqueArray(object({ id: branchId, revision: readString,
    handUse: optional(uniqueArray(object({ instanceId, use: handUse }), row => row.instanceId,
      ['instanceId'])),
    baseline: optional(decodeBaseline) }), branchKey)),
});
/** 片方が欠けていても、もう片方の読み取り結果を残す。 */
export function readNodeParts(input: unknown, path: RecordPath) {
  const node = isObject(input) ? input : {};
  const executable = decodeExecutableNode(node.executable, [...path, 'executable']);
  const historical = decodeHistoricalView(node.historical, [...path, 'historical']);
  if (!executable.ok && isObject(node.executable)) {
    const id = nodeId(node.executable.id);
    const parent = nullable(nodeId)(node.executable.parentId);
    if (id.ok && parent.ok && (!historical.ok || historical.value.nodeId === id.value)) {
      return { executable, historical, ancestry: { id: id.value, parentId: parent.value } };
    }
  }
  return { executable, historical };
}

/** 実行用と閲覧用の両方を必要とする呼び出し元に手順を返す。 */
const decodeHistoryNode: Decoder<HistoryNode> = (input, path = []) => {
  const { executable, historical } = readNodeParts(input, path);
  if (!executable.ok) return executable;
  if (!historical.ok) return historical;
  if (executable.value.id !== historical.value.nodeId) return fail('node-id-mismatch', path);
  return { ok: true, value: { executable: executable.value, historical: historical.value } };
};

export {
  decodeClauseOutcome, decodeEvaluationVersions, decodeExecutableNode, decodeHistoricalView,
  decodeHistoryNode,
};
