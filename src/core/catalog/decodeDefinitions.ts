import {
  array, byPresence, literals, nullable, object, optional, readBoolean, readCount, readPositive,
  readString, uniqueArray, variants,
} from '../decoding/decoder';
import type { Decoder } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import {
  clausePhase, duration, face, moveCause, moveReason, strings, summonMethod,
  negationPeriod, withSummonTreatments,
} from '../decoding/vocabulary';
import { decodeCardAttributes, zone } from '../state/decodeCards';
import { decodeActivationContract, checkContractReferences } from './decodeActivationContract';
import { decodeCondition } from './decodeCondition';
import { decodeSelector } from './decodeSelector';
import { decodeEvidence } from './decodeEvidence';
import { decodeOptionLabels } from './decodeOptionLabels';
import { checkTargetReferences, decodeTiming, domain, fieldZones, activationOpportunity }
  from './decodeTiming';
import type {
  CardDefinition, Catalog, ChoiceDefinition, ClauseAction, EffectClause,
  EffectDefinition, EffectReference, RestrictionDefinition, UsagePolicy,
} from './definitions';

const effectFields = {
  konamiId: readPositive, effectKey: readString, revision: readString,
  printedLabel: nullable(readString), domain,
};
/** 効果の識別子と参照する版を読む。 */
const decodeEffectReference: Decoder<EffectReference> = object(effectFields);
/** 禁止する行為と例外・有効期間を読む。 */
const decodeRestrictionDefinition: Decoder<RestrictionDefinition> = variants('action', {
  key: readString, forbidden: decodeSelector, exceptAny: optional(array(decodeSelector)),
  sourceZones: optional(fieldZones), affectedSide: optional(literals('actor', 'other')),
  starts: literals('activation', 'application', 'fieldEntry'), duration,
}, { summon: { methods: optional(array(summonMethod)) },
  activate: { appliesTo: optional(literals('target')) },
  move: { to: optional(literals('hand')) } });

const selected = { selector: decodeSelector };
const relativeSide = optional(literals('actor', 'other'));
const summonFields = {
  ...selected, destinationSide: relativeSide, destinationFace: optional(face),
  banishOnDeparture: optional(readBoolean),
  materials: optional(object({ choiceKey: readString, to: zone, face: optional(face),
    requiresSource: optional(readBoolean), releaseAsFusionMaterial: optional(readBoolean) })),
};
const actions = {
  move: { ...selected, to: zone, reason: moveReason, cause: moveCause,
    destinationSide: relativeSide, destinationFace: optional(face),
    grantsSetTurnActivation: optional(readBoolean), returnsToExtraDeck: optional(readBoolean) },
  summon: { ...summonFields, method: summonMethod },
  attach: selected, detach: selected,
  reveal: { ...selected, recipient: relativeSide },
  draw: { count: readPositive, recipient: relativeSide },
  banishTop: { count: readPositive, face: optional(face) },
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
}), byPresence('condition', object({
  kind: literals('checkPresence'), subject: literals('condition'), condition: decodeCondition,
}), withSummonTreatments(variants('kind', {}, actions), summonFields, literals('effect'))));
const cardChoice = { ...selected, minimum: readCount, maximum: readCount };
const identityFields = {
  attributes: optional(decodeCardAttributes), konamiIds: optional(array(readPositive)),
};
const choice = variants('kind', { key: readString }, {
  cards: cardChoice, targets: { ...cardChoice, requiredWhenAvailable: optional(readBoolean) },
  option: { optionKeys: strings,
    optionLabels: optional(decodeOptionLabels) },
  declareName: { selector: optional(object({ ...identityFields,
    relation: optional(literals('effectSource')) })),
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
  if (value.kind === 'targets' && value.requiredWhenAvailable
    && (value.minimum !== 0 || value.maximum !== 1)) {
    return fail('choice-bounds', [...path, 'requiredWhenAvailable'], '0–1');
  }
  return result;
};

/** 自動判定未対応の節でも出典と原文を残す。 */
const decodeEffectClause: Decoder<EffectClause> = variants('capability', {
  key: readString, phase: clausePhase, isMandatory: readBoolean,
  simultaneousGroup: optional(readString),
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

const effectRecord = object({
  fusionMaterials: optional(array(object(identityFields))),
  summonPolicy: optional(object({ methods: array(summonMethod), procedureKey: readString,
    usage: decodeUsagePolicy })),
  permitsQuickPlayFromHand: optional(object({ sourceZones: fieldZones, selector: decodeSelector })),
  canActivateOnSetTurn: optional(readBoolean), requiresSourceCleanup: optional(readBoolean),
  discardReplacement: optional(object({ to: literals('banished'), face, evidenceId: readString })),
  ...effectFields, grantSource: optional(decodeSelector),
  timing: decodeTiming(object({ condition: decodeCondition, opportunity: activationOpportunity })),
  activationContract: optional(decodeActivationContract),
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
    const group = clause.simultaneousGroup;
    if (group !== undefined) {
      const position = [...path, 'clauses', index, 'simultaneousGroup'];
      const anchor = result.value.clauses.find(entry => entry.key === group);
      if (!anchor) return fail('missing-entry', position, group);
      const hasPeer = result.value.clauses.some(entry =>
        entry !== clause && entry.simultaneousGroup === group);
      if (!hasPeer || anchor.simultaneousGroup !== group || anchor.phase !== clause.phase) {
        return fail('simultaneous-group-invalid', position, group);
      }
    }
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
  return checkTargetReferences(result.value, path)
    ?? checkContractReferences(result.value, path) ?? result;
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
  const { konamiId, effects } = result.value;
  for (const [index, effect] of effects.entries()) {
    const { fusionMaterials, summonPolicy } = effect;
    const at = [...path, 'effects', index];
    if (fusionMaterials && !fusionMaterials.length) {
      return fail('missing-entry', [...at, 'fusionMaterials'], 'fusionMaterials');
    }
    if (!summonPolicy) continue;
    const { procedureKey, usage } = summonPolicy;
    const procedures = effects.filter(candidate => candidate.domain === 'procedure'
      && candidate.timing.opportunity === 'procedure' && candidate.effectKey === procedureKey);
    if (procedures.length !== 1) {
      return fail('invalid-choice', [...at, 'summonPolicy', 'procedureKey'], procedureKey);
    }
    if (usage.reserveAt !== 'procedure' || usage.consumeOn !== 'application') {
      return fail('invalid-choice', [...at, 'summonPolicy', 'usage'], usage.key);
    }
  }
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
