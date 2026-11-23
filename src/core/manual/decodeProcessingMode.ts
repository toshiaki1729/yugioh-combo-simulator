import type { ProcessingMode } from './manual';
import type { Decoder } from '../decoding/decoder';
import { array, object, optional, readString, variants } from '../decoding/decoder';
import { clausePhase, nodeId, strings } from '../decoding/vocabulary';
import { decodeEffectReference } from '../catalog/decodeDefinitions';

/** 手動処理を確定した手順と、その理由を読む。 */
const decodeProcessingMode: Decoder<ProcessingMode> = variants('mode', {}, {
  automatic: {}, manual: {
    committedAt: nodeId, playerChoice: readString, evidenceNote: readString,
    evidenceIds: strings, remainingUnknowns: strings,
    manualPermission: optional(decodeEffectReference),
    manualClauses: optional(array(object({
      effect: decodeEffectReference, clauseKey: readString, phase: clausePhase,
    }))),
  },
});

export { decodeProcessingMode };
