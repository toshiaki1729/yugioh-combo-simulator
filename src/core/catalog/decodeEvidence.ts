import {
  byPresence, literals, object, optional, readBoolean, readCount, readPositive, readString,
  uniqueArray,
} from '../decoding/decoder';
import { strings } from '../decoding/vocabulary';
import type { Decoder } from '../decoding/decoder';
import type { Evidence, RulesContext } from './evidence';

const copyLimit = object({ konamiId: readPositive, maximum: readCount });

/** 保存時点の環境と、そのリストで明示された枚数制限を読む。 */
const decodeRulesContext: Decoder<RulesContext> = object({
  format: literals('MD', 'OCG'), list: optional(readString), effectiveDate: optional(readString),
  copyLimits: optional(uniqueArray(copyLimit, limit => limit.konamiId, ['konamiId'])),
});

const evidence = {
  id: readString, kind: literals('cardText', 'supplement', 'officialQa', 'application',
    'mdObservation'),
  url: readString, context: decodeRulesContext, premises: strings, isUnconfirmed: readBoolean,
  derivedFrom: strings,
};

/** 取得日か参照元の版を確認して、出典を読む。 */
const decodeEvidence: Decoder<Evidence> = byPresence('capturedOn',
  object({ ...evidence, capturedOn: readString, sourceRevision: optional(readString) }),
  object({ ...evidence, sourceRevision: readString }),
);

export { decodeEvidence, decodeRulesContext };
