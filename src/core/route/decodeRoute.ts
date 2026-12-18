import { decodeCondition } from '../catalog/decodeDefinitions';
import { decodeRulesContext } from '../catalog/decodeEvidence';
import type { Decoder } from '../decoding/decoder';
import {
  array, isObject, literals, nullable, object, optional, readCount, readString, uniqueArray,
  readPositive, variants,
} from '../decoding/decoder';
import {
  branchId, handUse, instanceId, nodeId, player, strings, windowId,
} from '../decoding/vocabulary';
import {
  cardFields, decodeCardAttributes, decodeLocation, nonHandZones,
} from '../state/decodeCards';
import { decodeNegatedEffects, histories } from '../state/decodeGameState';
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
  assumeDeckIdentity: { instanceId, konamiId: readPositive, cardName: readString,
    selection: optional(object({ clauseKey: readString, choiceKey: optional(readString) })) },
});

const namedCard = { ...cardFields, owner: nullable(player), displayName: readString,
  candidateInstances: optional(uniqueArray(instanceId, id => id)) };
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
const goal = optional(object({
  description: readString, deadline: optional(readString),
  result: literals('reached', 'unreached', 'unassessed'),
}));
const decodeBaseline = object({ id: branchId, revision: readString, tip: nodeId });
const noteFields = { interruptionDetails: strings, unresolved: strings,
  stopReason: optional(readString) };
/** 着地点のカード・回数・制約・未確認条件を読む。 */
const decodeLanding: Decoder<Landing> = object({
  viewer: optional(player),
  faceDownExtraCount: optional(readCount),
  opponentDrawCount: optional(readCount),
  cards: uniqueArray(decodeLandingCard, card => card.instanceId, ['instanceId']),
  ...histories, ...noteFields, manualNodeIds: array(nodeId), goal,
  criticalWindows: optional(array(windowId)),
  negatedEffects: optional(decodeNegatedEffects),
  baseline: optional(decodeBaseline),
  parent: optional(decodeBaseline),
});
const choiceKeys = { choiceKey: readString, clauseKey: optional(readString) };
const decodeChoiceOrigin = object({ nodeId, ...choiceKeys });
/** 応答の機会、節の選択、自分の操作や誘発順による分岐を区別する。 */
const decodeForkPoint: Decoder<ForkPoint> = variants('kind', { nodeId }, {
  window: { windowId }, choice: { ...choiceKeys, alternativeNodeId: optional(nodeId) },
  decision: { originNodeId: nodeId, decision: literals('action', 'triggerOrder') },
});
/** 元のメモへの参照と、手順を記録したかどうかを読む。 */
const decodeMemoReference: Decoder<MemoReference> = object({
  document: readString, entry: readString, status: literals('recorded', 'unexplored'),
});
const branchFields = {
  id: branchId, revision: readString, previousRevision: optional(readString),
  landingViewer: optional(player),
  landingParent: optional(decodeBaseline),
  openingId: readString, context: decodeRulesContext,
  tip: nodeId, fork: nullable(decodeForkPoint), goal,
  criticalWindows: array(windowId), memo: array(decodeMemoReference),
  notes: optional(object(noteFields)),
};
/** 版・初手・分岐元・先端を一つのルートの記録として読む。 */
const decodeBranch: Decoder<Branch> = object(branchFields);
/** 初手のまま保存する場合に限り、先端のない枝も読めるようにする。 */
export const decodeBranchWithNullableTip = object({ ...branchFields, tip: nullable(nodeId) });

export {
  decodeBaseline, decodeBranch, decodeBranchPremise, decodeChoiceOrigin, decodeForkPoint,
  decodeLanding, decodeLandingCard, decodeMemoReference,
};
