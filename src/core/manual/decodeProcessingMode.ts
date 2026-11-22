import type { ProcessingMode } from './manual';
import type { Decoder } from '../decoding/decoder';
import { readString, variants } from '../decoding/decoder';
import { nodeId, strings } from '../decoding/vocabulary';

/** 手動処理を確定した手順と、その理由を読む。 */
const decodeProcessingMode: Decoder<ProcessingMode> = variants('mode', {}, {
  automatic: {}, manual: {
    committedAt: nodeId, playerChoice: readString, evidenceNote: readString,
    evidenceIds: strings, remainingUnknowns: strings,
  },
});

export { decodeProcessingMode };
