import {
  array, byPresence, literals, nullable, object, optional, readBoolean, readCount, readPositive,
  readString, uniqueArray, variants,
} from '../decoding/decoder';
import type { Decoder, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import {
  clausePhase, duration, face, moveCause, moveReason, strings, summonMethod,
  negationPeriod, withSummonTreatments,
} from '../decoding/vocabulary';
import { decodeCardAttributes, zone } from '../state/decodeCards';
import { decodeEvidence } from './decodeEvidence';
import { decodeOptionLabels } from './decodeOptionLabels';
import { checkTargetReferences, decodeTiming, domain, fieldZones, responseConditions }
  from './decodeTiming';
import type {
  CardDefinition, Catalog, ChoiceDefinition, ClauseAction, Condition, EffectClause,
  EffectDefinition, EffectReference, RestrictionDefinition, Selector, UsagePolicy,
} from './definitions';

const effectFields = {
  konamiId: readPositive, effectKey: readString, revision: readString,
  printedLabel: nullable(readString), domain,
};
/** 効果の識別子と参照する版を読む。 */
const decodeEffectReference: Decoder<EffectReference> = object(effectFields);
/** 選択範囲を表す条件を読む。 */
const decodeSelector: Decoder<Selector> = object({
  zones: array(zone), side: literals('actor', 'other', 'either'),
  attributes: optional(decodeCardAttributes), konamiIds: optional(array(readPositive)),
  maxLevel: optional(readPositive), face: optional(face), forEffectNegation: optional(readBoolean),
  excludedKonamiIds: optional(array(readPositive)),
  relation: optional(literals('effectSource', 'itsMaterial', 'triggerSource', 'declaredName')),
});
/** 禁止する行為と例外・有効期間を読む。 */
const decodeRestrictionDefinition: Decoder<RestrictionDefinition> = variants('action', {
  key: readString, forbidden: decodeSelector, exceptAny: optional(array(decodeSelector)),
  sourceZones: optional(fieldZones), affectedSide: optional(literals('actor', 'other')),
  starts: literals('activation', 'application', 'fieldEntry'), duration,
}, { summon: { methods: optional(array(summonMethod)) }, activate: {}, move: {} });

const selected = { selector: decodeSelector };
const relativeSide = optional(literals('actor', 'other'));
const summonFields = {
  ...selected, destinationSide: relativeSide,
  materials: optional(object({ choiceKey: readString, to: zone, face: optional(face) })),
};
const actions = {
  move: { ...selected, to: zone, reason: moveReason, cause: moveCause,
    destinationSide: relativeSide, destinationFace: optional(face),
    grantsSetTurnActivation: optional(readBoolean) },
  summon: { ...summonFields, method: summonMethod },
  attach: selected, detach: selected,
  reveal: { ...selected, recipient: relativeSide },
  draw: { count: readPositive, recipient: relativeSide }, banishTop: { count: readPositive },
  choose: {}, shuffle: { ruleDeck: relativeSide }, declareName: {},
  negateActivation: { link: optional(literals('respondedLink')) },
  negateEffect: { link: optional(literals('respondedLink')) },
  checkPresence: { subject: literals('respondedLink', 'triggerSource', 'faceUpSourceInZone') },
  negateInstance: { ...selected, ...negationPeriod },
  payLifePoints: { amount: readPositive, payer: relativeSide },
  restrict: { restriction: decodeRestrictionDefinition },
};
/** 節の処理に固有の引数を読む。 */
const decodeClauseAction: Decoder<ClauseAction> = byPresence('requiredField', object({
  kind: literals('checkPresence'), subject: literals('faceUpSourceInZone'),
  requiredField: object({ zones: fieldZones, requiresSameSlot: optional(readBoolean),
    requiresSameController: optional(readBoolean) }),
}), withSummonTreatments(variants('kind', {}, actions), summonFields, literals('effect')));
const actionKind = literals(...Object.keys(actions) as (keyof typeof actions)[]);
const cardChoice = { ...selected, minimum: readCount, maximum: readCount };
const choice = variants('kind', { key: readString }, {
  cards: cardChoice, targets: cardChoice, option: { optionKeys: strings,
    optionLabels: optional(decodeOptionLabels) },
  declareName: { selector: optional(object({ attributes: optional(decodeCardAttributes),
    konamiIds: optional(array(readPositive)), relation: optional(literals('effectSource')) })),
    distinctWithin: optional(readString),
    period: optional(literals('turn', 'duel')) },
});

/** 選択の種類ごとに条件を読み、選択枚数の範囲を確かめる。 */
const decodeChoiceDefinition: Decoder<ChoiceDefinition> = (input, path = []) => {
  const result = choice(input, path);
  if (!result.ok) return result;
  const value = result.value;
  if (value.kind === 'option') {
    const keys = Object.keys(value.optionLabels ?? {});
    const extra = keys.find(key => !value.optionKeys.includes(key));
    if (extra !== undefined) return fail('unexpected-field', [...path, 'optionLabels', extra]);
  }
  if ('maximum' in value && value.maximum < value.minimum) {
    return fail('choice-bounds', [...path, 'maximum'], String(value.minimum));
  }
  return result;
};

/** 自動判定未対応の節でも出典と原文を残す。 */
const decodeEffectClause: Decoder<EffectClause> = variants('capability', {
  key: readString, phase: clausePhase, isMandatory: readBoolean,
  requiresApplied: optional(readString), subjectChoice: optional(readString),
  whenOption: optional(object({ choiceKey: readString, optionKey: readString })),
  choices: uniqueArray(decodeChoiceDefinition, choice => choice.key, ['key']),
  evidenceId: readString,
}, { supported: { action: decodeClauseAction, sourceText: optional(readString) },
  unsupported: { sourceText: readString, fieldEntryZones: optional(fieldZones) } });

/** 回数を共有する範囲と消費する時点を読む。 */
const decodeUsagePolicy: Decoder<UsagePolicy> = object({
  key: readString, scope: literals('player', 'group', 'cardName', 'instance', 'occurrence'),
  groupKey: optional(readString), period: literals('turn', 'duel'), limit: readPositive,
  reserveAt: literals('activation', 'procedure'),
  consumeOn: literals('use', 'successfulActivation', 'application'),
});

const childInputs: Decoder<unknown[]> = (input, path = []) =>
  Array.isArray(input) ? { ok: true, value: input } : fail('invalid-array', path);
const group = { conditions: childInputs };
const condition = variants('kind', {}, {
  present: { ...selected, minimum: readCount },
  absent: selected, outsideDamageStep: {},
  controlsNoCards: {}, targetAvailable: { clauseKey: readString, choiceKey: readString },
  ...responseConditions,
  summoned: { ...selected, methods: array(summonMethod) },
  respondsTo: { operations: array(actionKind) }, all: group, any: group,
  unsupported: { sourceText: readString, evidenceId: readString },
});

type ConditionWork = { input: unknown; path: RecordPath; output: Condition[] } | { leave: unknown };

/** 入れ子の条件を呼び出しスタックの深さに依存せずに読む。 */
const decodeCondition: Decoder<Condition> = (input, path = []) => {
  const roots: Condition[] = [];
  const work: ConditionWork[] = [{ input, path, output: roots }];
  const ancestors = new Set<unknown>();
  while (work.length) {
    const entry = work.pop()!;
    if ('leave' in entry) {
      ancestors.delete(entry.leave);
      continue;
    }
    if (ancestors.has(entry.input)) return fail('cyclic-condition', entry.path);
    const result = condition(entry.input, entry.path);
    if (!result.ok) return result;
    const value = result.value;
    if (value.kind !== 'all' && value.kind !== 'any') {
      entry.output.push(value);
      continue;
    }
    const children: Condition[] = [];
    entry.output.push({ kind: value.kind, conditions: children });
    ancestors.add(entry.input);
    work.push({ leave: entry.input });
    for (let i = value.conditions.length - 1; i >= 0; i--) {
      work.push({ input: value.conditions[i], path: [...entry.path, 'conditions', i],
        output: children });
    }
  }
  return { ok: true, value: roots[0] };
};

const effectRecord = object({
  permitsQuickPlayFromHand: optional(object({ sourceZones: fieldZones, selector: decodeSelector })),
  canActivateOnSetTurn: optional(readBoolean), requiresSourceCleanup: optional(readBoolean),
  discardReplacement: optional(object({ to: literals('banished'), face, evidenceId: readString })),
  ...effectFields, grantSource: optional(decodeSelector), timing: decodeTiming,
  conditions: array(decodeCondition), clauses: uniqueArray(decodeEffectClause, clause => clause.key,
    ['key']),
  usage: uniqueArray(decodeUsagePolicy, policy => policy.key, ['key']), evidenceIds: strings,
});

function canReferencePhase(from: EffectClause['phase'], at: EffectClause['phase']) {
  return from === at || (from === 'activation' && at === 'resolution');
}

/** 解決後の結果は発動時に使えない。選択肢は同じ節で選んだものも参照できる。 */
const decodeEffectDefinition: Decoder<EffectDefinition> = (input, path = []) => {
  const result = effectRecord(input, path);
  if (!result.ok) return result;
  if (result.value.grantSource && result.value.domain !== 'granted') {
    return fail('unexpected-field', [...path, 'grantSource'], 'grantSource');
  }
  const earlier = new Map<string, EffectClause>();
  for (const [index, clause] of result.value.clauses.entries()) {
    if (clause.requiresApplied !== undefined) {
      const prior = earlier.get(clause.requiresApplied);
      if (!prior || !canReferencePhase(prior.phase, clause.phase)) {
        return fail('clause-prerequisite-invalid', [...path, 'clauses', index, 'requiresApplied'],
          clause.requiresApplied);
      }
    }
    earlier.set(clause.key, clause);
    if (clause.whenOption) {
      const { choiceKey, optionKey } = clause.whenOption;
      const available = [...earlier.values()].filter(entry =>
        canReferencePhase(entry.phase, clause.phase));
      const choices = available.flatMap(entry => entry.choices)
        .filter(choice => choice.key === choiceKey);
      const position = [...path, 'clauses', index, 'whenOption'];
      if (choices.length !== 1 || choices[0].kind !== 'option') {
        return fail('option-choice-invalid', [...position, 'choiceKey'], choiceKey);
      }
      if (!choices[0].optionKeys.includes(optionKey)) {
        return fail('invalid-choice', [...position, 'optionKey'], choices[0].optionKeys.join('、'));
      }
    }
  }
  return checkTargetReferences(result.value, path) ?? result;
};

const effectIdentity = ({ konamiId, effectKey, domain, printedLabel, revision }: EffectReference) =>
  JSON.stringify([konamiId, effectKey, domain, printedLabel, revision]);
const effects = uniqueArray(decodeEffectDefinition, effectIdentity, ['effectKey']);
const card = object({
  konamiId: readPositive, name: readString, aliases: strings, attributes: decodeCardAttributes,
  isQuickPlaySpell: optional(readBoolean), isCounterTrap: optional(readBoolean),
  isFieldSpell: optional(readBoolean),
  revision: readString, effects, previousEffects: optional(effects), evidenceIds: strings,
});

/** カードに収録された各効果の参照が、このカードを指すことを確かめる。 */
const decodeCardDefinition: Decoder<CardDefinition> = (input, path = []) => {
  const result = card(input, path);
  if (!result.ok) return result;
  const { konamiId } = result.value;
  const identities = new Set<string>();
  for (const key of ['effects', 'previousEffects'] as const) {
    for (const [index, effect] of (result.value[key] ?? []).entries()) {
      const at = [...path, key, index];
      if (effect.konamiId !== konamiId) {
        return fail('effect-owner-mismatch', [...at, 'konamiId'], String(konamiId));
      }
      const id = effectIdentity(effect);
      if (identities.has(id)) return fail('duplicate-id', [...at, 'effectKey'], id);
      identities.add(id);
    }
  }
  return result;
};

/** カード定義と出典を読み、それぞれの識別子の重複を調べる。 */
const decodeCatalog: Decoder<Catalog> = object({
  cards: uniqueArray(decodeCardDefinition, card => card.konamiId, ['konamiId']),
  evidence: uniqueArray(decodeEvidence, entry => entry.id, ['id']),
});

export {
  decodeCardDefinition, decodeCatalog, decodeChoiceDefinition, decodeClauseAction, decodeCondition,
  decodeEffectClause, decodeEffectDefinition, decodeEffectReference, decodeRestrictionDefinition,
  decodeSelector, decodeUsagePolicy,
};
