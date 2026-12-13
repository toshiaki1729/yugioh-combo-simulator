import {
  array, decodeBaseline, decodeBranchId, decodeBranchWithNullableTip, decodeCardAttributes,
  decodeDiagnostic, decodeEffectReference, decodeEvidence, decodeInstanceId, decodeLanding,
  decodeLocatedCard, decodeNodeId, decodeOpening, decodePlayer, isObject, literals, nullable,
  object, optional, readBoolean, readCount, readPositive, readString, refuseRecord, uniqueArray,
  variants, type Decoder,
} from '../core';
import {
  BASELINE_BRANCH_ID, decodeRouteGoals, goalZones, type BookRevision, type GoalKnowledge,
  type LandingFacts, type RouteBook,
} from '../moves';

function decodeMap<T>(decodeKey: Decoder<string>, decodeValue: Decoder<T>):
  Decoder<Record<string, T>> {
  return (input, path = []) => {
    if (!isObject(input)) return refuseRecord('invalid-object', path);
    const entries: [string, T][] = [];
    for (const [key, value] of Object.entries(input)) {
      const position = [...path, key];
      const name = decodeKey(key, position);
      if (!name.ok) return name;
      const item = decodeValue(value, position);
      if (!item.ok) return item;
      entries.push([name.value, item.value]);
    }
    return { ok: true, value: Object.fromEntries(entries) };
  };
}

const decimal: Decoder<string> = (input, path = []) =>
  typeof input === 'string' && /^(0|[1-9][0-9]*)$/u.test(input)
    ? { ok: true, value: input } : refuseRecord('invalid-integer', path, '0');

const branchRef = object({ id: decodeBranchId, revision: readString });
const heads = decodeMap(decodeBranchId, readString);

const decodeHeads: Decoder<RouteBook['heads']> = (input, path = []) => {
  const result = heads(input, path);
  if (!result.ok || Object.hasOwn(result.value, BASELINE_BRANCH_ID)) return result;
  return refuseRecord('missing-entry', path, BASELINE_BRANCH_ID);
};

/** 初手だけのルートでも保存する項目。採番位置と保存の版は整数の文字列のまま扱う。 */
export const bookHeaderFields = {
  opening: decodeOpening, counter: decimal, saveRevision: decimal,
  forkReviews: optional(decodeMap(readString, branchRef)), heads: decodeHeads,
  goals: decodeRouteGoals,
};

/** 正本で共有する出典を、当時の並び順のまま読む。 */
export const decodeBookEvidence: Decoder<RouteBook['evidence']> =
  uniqueArray(decodeEvidence, row => row.id, ['id']);

const zone = literals(...goalZones);
const knowledge = object({
  slots: array(object({ zone: optional(zone), byOwner: readBoolean, visible: readBoolean })),
  sources: array(object({
    id: decodeInstanceId, owner: nullable(decodePlayer), konamiId: optional(readPositive),
    excluded: optional(array(readPositive)), attributes: optional(decodeCardAttributes),
    section: optional(literals('main', 'extra')),
  })),
  layouts: array(array(array(decodeInstanceId))),
  anonymousLimits: decodeMap(decimal, readCount),
  copyGroupIds: optional(decodeMap(decimal, readPositive)), viewer: decodePlayer,
});
const decodeKnowledge: Decoder<GoalKnowledge> = (input, path = []) => {
  const result = knowledge(input, path);
  if (!result.ok) return result;
  const { slots, layouts } = result.value;
  if (layouts.some(layout => layout.length !== slots.length)) {
    return refuseRecord('invalid-identity-layout', [...path, 'layouts']);
  }
  return result;
};

// 現在の判定文で作り直すと、目標の変更前に表示した理由を失う。
const status = literals('reached', 'unreached', 'undecidable');
const alternative = object({
  konamiId: readPositive, cardName: readString, zone, count: readPositive,
  attributes: optional(decodeCardAttributes), status,
  code: optional(literals('goal-card-unknown')), reason: optional(readString),
});
const condition = object({
  status, alternatives: array(alternative),
  issue: optional(literals('empty-condition')), reason: optional(readString),
});
const tier = object({
  name: readString, status, conditions: array(condition), unmet: array(condition),
  issue: optional(literals('empty-tier')), reason: optional(readString),
});
// evaluateGoals の推論型では highest が必須で、空欄の理由が現在の文言に限定されている。
// 実際は未達成なら highest がなく、理由には記録時の文言が入る。
const evaluation = object({
  revision: readString, tiers: array(tier), highest: optional(tier),
  higherUndecidable: array(tier), summary: readString,
}) as Decoder<NonNullable<LandingFacts['evaluation']>>;
const decodeLandingFacts: Decoder<LandingFacts> = object({
  knowledge: optional(decodeKnowledge),
  effects: array(object({
    source: decodeLocatedCard, effect: decodeEffectReference, cardName: readString,
    status: literals('proven-at-window', 'unused-in-record'),
  })),
  evaluation: optional(evaluation),
});

const change = variants('kind', {}, {
  create: {}, fork: {}, continue: {}, undo: {}, revision: {}, repair: {},
  replace: { actionIndex: readCount }, insertBefore: { actionIndex: readCount },
  restore: { source: branchRef },
});
const steps = variants('status', { nodeId: decodeNodeId, previousNodeId: nullable(decodeNodeId) }, {
  replayed: {}, failed: { diagnostic: decodeDiagnostic },
  'awaiting-recheck': { blockedBy: decodeNodeId },
});
const edit = object({
  kind: literals('replace', 'insertBefore'), source: branchRef, target: array(decodeNodeId),
  submitted: array(decodeNodeId), steps: array(steps),
});
const revision = object({
  createdAt: readCount, baseActionCount: optional(readCount), change,
  branch: decodeBranchWithNullableTip, parent: nullable(branchRef),
  derivedName: optional(readString), customName: optional(readString),
  actions: array(array(decodeNodeId)), landing: optional(decodeLanding),
  landingFacts: optional(decodeLandingFacts),
  stopped: optional(object({
    baseline: optional(decodeBaseline), parent: optional(decodeBaseline),
  })),
  markedCard: optional(readPositive), edit: optional(edit),
  pathConditions: optional(array(readString)),
});

/** 操作の区切りと枝の先端を照合し、手順の本文は個別に読む。 */
export const decodeBookRevision: Decoder<BookRevision> = (input, path = []) => {
  const result = revision(input, path);
  if (!result.ok) return result;
  const { branch, actions } = result.value;
  if (actions.some(group => !group.length) || (actions.at(-1)?.at(-1) ?? null) !== branch.tip) {
    return refuseRecord('node-id-mismatch', [...path, 'actions']);
  }
  return result;
};
