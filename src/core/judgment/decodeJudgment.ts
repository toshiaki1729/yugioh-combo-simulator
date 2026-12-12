import type { Diagnostic, Judgment, JudgmentStatus } from './judgment';
import type { Decoder } from '../decoding/decoder';
import { array, literals, object, optional, readCount, readString, variants }
  from '../decoding/decoder';
import { instanceId, nodeId, occurrenceId, player, strings } from '../decoding/vocabulary';

const pathPart: Decoder<string | number> = (input, path) =>
  typeof input === 'number' ? readCount(input, path) : readString(input, path);
/** 当時の理由と記録内の位置をそのまま読む。 */
const decodeDiagnostic: Decoder<Diagnostic> = object({
  code: readString, reason: readString, path: array(pathPart), detail: optional(readString),
  nodeId: optional(nodeId), clauseKey: optional(readString), factKey: optional(readString),
  unnamedCardIds: optional(array(instanceId)),
  drawCorrection: optional(object({ nodeId, index: readCount, player })),
});
/** 保存された判定の区分を読む。 */
const decodeJudgmentStatus: Decoder<JudgmentStatus> = literals(
  '合法', '条件を満たさない', '情報不足', '自動判定未対応', 'ルール上不可能',
);
/** 判定と、その由来・範囲・根拠を読む。 */
const decodeJudgment: Decoder<Judgment> = object({
  status: decodeJudgmentStatus, origin: literals('recorded', 'recomputed', 'manual'),
  scope: literals('move', 'clause', 'condition', 'invariant'),
  finding: decodeDiagnostic, evidenceIds: strings,
  checkedStates: optional(array(variants('kind', {}, {
    restriction: { id: readString, startsAt: nodeId },
    negation: { occurrenceId, startsAt: optional(nodeId) },
    banishOnDeparture: { occurrenceId },
  }))),
});

export { decodeDiagnostic, decodeJudgment, decodeJudgmentStatus };
