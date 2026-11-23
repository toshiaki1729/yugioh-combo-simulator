import type {
  ActiveRestriction, CardOutcome, DeckKnowledge, RecordedOperation, UsageCommitment,
  UsageSubject, UsageTransition,
} from './operations';
import type { Decoder } from '../decoding/decoder';
import { decodeEffectReference, decodeRestrictionDefinition } from '../catalog/decodeDefinitions';
import {
  array, byPresence, literals, object, optional, readPositive, readString, variants,
} from '../decoding/decoder';
import {
  face, instanceId, linkId, moveCause, moveReason, negationPeriod, nodeId, player, summonMethod,
  withSummonTreatments,
} from '../decoding/vocabulary';
import {
  decodeExtraMonsterPlacement, decodeFieldOccurrence, decodeFieldPlacement, decodeLocatedCard,
  decodeLocation,
} from '../state/decodeCards';

const instances = array(instanceId);
/** 既知の順序と順序不明の個体を区別する。 */
const decodeDeckKnowledge: Decoder<DeckKnowledge> = object({
  knownTop: instances, knownBottom: instances, unordered: instances,
});
/** 未確定の結果では、候補をすべて残す。 */
const decodeCardOutcome: Decoder<CardOutcome> = variants('kind', {}, {
  sampled: { instanceId }, specified: { instanceId },
  unknown: { resultId: instanceId, candidates: instances, owner: optional(player) },
});
/** 回数制限を共有する対象に必要な参照を読む。 */
const decodeUsageSubject: Decoder<UsageSubject> = variants('scope', {
  player, policyKey: readString,
}, {
  player: {}, group: { groupKey: readString }, cardName: { konamiId: readPositive },
  instance: { instanceId }, occurrence: { occurrence: decodeFieldOccurrence },
});
/** 回数を確保した発動か召喚手順を特定する。 */
const decodeUsageCommitment: Decoder<UsageCommitment> = byPresence('linkId', object({ linkId }),
  object({ procedureNodeId: nodeId }));
const usage = {
  subject: decodeUsageSubject, effect: decodeEffectReference, commitment: decodeUsageCommitment,
  transition: literals('reserve', 'confirm', 'consume', 'release'),
};
/** 回数制限の対象・参照する効果・更新内容を読む。 */
const decodeUsageTransition: Decoder<UsageTransition> = object({
  kind: literals('usage'), ...usage,
});
/** 発生元と適用を開始した手順を含む制約を読む。 */
const decodeActiveRestriction: Decoder<ActiveRestriction> = object({
  id: readString, definition: decodeRestrictionDefinition, player,
  source: decodeLocatedCard, startsAt: nodeId,
});

const card = decodeLocatedCard;
const to = decodeLocation;
const host = decodeFieldOccurrence;
const results = array(decodeCardOutcome);
const summon = { card, to: decodeFieldPlacement, materials: array(object({ card, to })) };
const asMonster = object({ cause: literals('effect'), effect: decodeEffectReference,
  clauseKey: readString });
const replacedDiscard = object({
  kind: literals('move'), reason: literals('discard'), card, cause: moveCause,
  to: object({ zone: literals('banished'), player, face }),
  replacedBy: object({ cause: literals('effect'), evidenceId: readString,
    effect: optional(decodeEffectReference) }),
});
const extraPlacement = object({
  kind: literals('move'), reason: literals('place'), cause: literals('effect'),
  card, to: decodeExtraMonsterPlacement,
  placementEffect: object({ effect: decodeEffectReference, clauseKey: readString,
    actor: optional(player) }),
});
const operations = {
  move: { card, to, reason: moveReason, cause: moveCause },
  summon: { ...summon, method: summonMethod },
  attach: { card, host }, detach: { material: instanceId, host, to },
  reveal: { card, toPlayer: player, observedInstanceId: optional(instanceId) },
  draw: { player, results }, banishTop: { player, face, results },
  shuffle: { player, outcome: literals('sampled', 'specified'), order: decodeDeckKnowledge },
  payLifePoints: { player, amount: readPositive },
  declareName: { player, historyKey: readString, konamiId: readPositive },
  negateActivation: { linkId }, negateEffect: { linkId },
  negateInstance: { occurrence: host, ...negationPeriod },
  applyRestriction: { restriction: decodeActiveRestriction },
  expireRestriction: { restrictionId: readString },
};
const shuffle = variants('outcome', { kind: literals('shuffle'), player }, {
  unknown: { order: optional(decodeDeckKnowledge) },
  sampled: { order: decodeDeckKnowledge }, specified: { order: decodeDeckKnowledge },
});
function withRecordedTreatments<T>(standard: Decoder<T>) {
  const withSummons = withSummonTreatments(standard, summon, asMonster);
  const regular = byPresence('placementEffect', extraPlacement,
    byPresence('replacedBy', replacedDiscard, withSummons));
  return byPresence('outcome', shuffle, regular);
}
const decodeClauseOperation = withRecordedTreatments(variants('kind', {}, operations));
/** 操作の種類に応じて、記録済みの引数と結果を読む。 */
const decodeRecordedOperation: Decoder<RecordedOperation> = withRecordedTreatments(
  variants('kind', {}, { ...operations, usage }),
);

export {
  decodeActiveRestriction, decodeCardOutcome, decodeClauseOperation, decodeDeckKnowledge,
  decodeRecordedOperation, decodeUsageCommitment, decodeUsageSubject, decodeUsageTransition,
};
