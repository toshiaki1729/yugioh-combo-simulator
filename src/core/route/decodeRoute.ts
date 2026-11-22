import { decodeCondition } from '../catalog/decodeDefinitions';
import { decodeRulesContext } from '../catalog/decodeEvidence';
import type { Decoder } from '../decoding/decoder';
import {
  array, isObject, literals, nullable, object, optional, readString, uniqueArray, variants,
} from '../decoding/decoder';
import {
  branchId, handUse, instanceId, nodeId, player, strings, windowId,
} from '../decoding/vocabulary';
import {
  cardFields, decodeCardAttributes, decodeLocation, nonHandZones,
} from '../state/decodeCards';
import { histories } from '../state/decodeGameState';
import type {
  Branch, BranchPremise, ForkPoint, Landing, LandingCard, MemoReference,
} from './route';

const introduced = object({ ...cardFields, location: decodeLocation });
/** この分岐で追加する個体か、既存の個体についての仮定を読む。 */
const decodeBranchPremise: Decoder<BranchPremise> = variants('kind', {
  assumptions: strings, evidenceIds: strings, requiredConditions: optional(array(decodeCondition)),
}, {
  introduce: { cards: uniqueArray(introduced, card => card.instanceId, ['instanceId']) },
  assumeAttributes: { instanceId, attributes: decodeCardAttributes },
});

const namedCard = { ...cardFields, owner: nullable(player), displayName: readString };
const handCard = object({
  ...namedCard, location: object({ zone: literals('hand'), player }), use: handUse,
});
const otherCard = object({ ...namedCard, location: variants('zone', {}, nonHandZones) });
/** 手札での使用可否と、着地点でのカードの所在を読む。 */
const decodeLandingCard: Decoder<LandingCard> = (input, path) => {
  if (isObject(input) && isObject(input.location) && input.location.zone === 'hand') {
    return handCard(input, path);
  }
  return otherCard(input, path);
};
/** 着地点のカード・回数・制約・未確認条件を読む。 */
const decodeLanding: Decoder<Landing> = object({
  cards: uniqueArray(decodeLandingCard, card => card.instanceId, ['instanceId']),
  ...histories, manualNodeIds: array(nodeId), interruptionDetails: strings, unresolved: strings,
  stopReason: optional(readString),
});
/** 応答の機会からの分岐か、選択による分岐かを区別する。 */
const decodeForkPoint: Decoder<ForkPoint> = variants('kind', { nodeId }, {
  window: { windowId }, choice: { choiceKey: readString },
});
/** 元のメモへの参照と、手順を記録したかどうかを読む。 */
const decodeMemoReference: Decoder<MemoReference> = object({
  document: readString, entry: readString, status: literals('recorded', 'unexplored'),
});
/** 版・初手・分岐元・先端を一つのルートの記録として読む。 */
const decodeBranch: Decoder<Branch> = object({
  id: branchId, revision: readString, openingId: readString, context: decodeRulesContext,
  tip: nodeId, fork: nullable(decodeForkPoint), goal: optional(object({
    description: readString, deadline: optional(readString),
    result: literals('reached', 'unreached', 'unassessed'),
  })),
  criticalWindows: array(windowId), memo: array(decodeMemoReference),
});

export {
  decodeBranch, decodeBranchPremise, decodeForkPoint, decodeLanding, decodeLandingCard,
  decodeMemoReference,
};
