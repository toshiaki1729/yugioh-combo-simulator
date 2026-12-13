import { array, byPresence, literals, object, optional, readBoolean, uniqueArray, variants }
  from '../decoding/decoder';
import type { Decoder, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { face, phase, moveReason, summonMethod } from '../decoding/vocabulary';
import { zone } from '../state/decodeCards';
import type { EffectDefinition } from './definitions';

/** 発動時と解決時に必要なフィールドの領域を共通の形式で読む。 */
export const fieldZones = uniqueArray(
  literals('monster', 'extraMonster', 'fieldSpell', 'spellTrap'), zone => zone);

const activations = ['open', 'trigger', 'response', 'linkResponse'] as const;
/** 応答または起動の機会を読む。 */
export const activationOpportunity = literals(...activations);
const opportunities = uniqueArray(activationOpportunity, value => value);
const single = literals(...activations, 'continuous', 'procedure');
const opportunity: Decoder<EffectDefinition['timing']['opportunity']> = (input, path = []) => {
  if (!Array.isArray(input)) return single(input, path);
  return input.length ? opportunities(input, path) : fail('invalid-choice', path,
    activations.join('・'));
};

const fieldSource = object({ zones: fieldZones, face: optional(face) });

/** 発動した効果の領域を読む。 */
export const domain = literals('monster', 'pendulum', 'spellTrap', 'procedure', 'granted');

/** 直前の効果の発動元または解決時の処理に関する条件を読む。 */
export const responseConditions = {
  outsideCounterTrapResponse: {},
  respondedFieldEffect: { domains: array(domain), source: fieldSource,
    side: optional(literals('actor', 'other')), includesCardActivation: optional(readBoolean),
    sourceAtActivation: optional(readBoolean) },
  respondedResolution: { actions: array(variants('kind', {}, {
    move: { from: zone, to: zone, reason: moveReason },
    summon: { from: zone, method: summonMethod }, draw: {},
  })) },
};

/** 発動条件から参照する対象の選択を、同じ効果の発動時の節に限る。 */
export function checkTargetReferences(effect: EffectDefinition, path: RecordPath,
  conditions = effect.conditions, key: 'condition' | 'conditions' = 'conditions') {
  const pending = conditions.map((condition, i) =>
    ({ condition, at: key === 'condition' ? [...path, key] : [...path, key, i] }));
  while (pending.length) {
    const { condition, at } = pending.pop()!;
    if (condition.kind === 'all' || condition.kind === 'any') {
      condition.conditions.forEach((child, i) =>
        pending.push({ condition: child, at: [...at, 'conditions', i] }));
    }
    if (condition.kind !== 'targetAvailable') continue;
    const clause = effect.clauses.find(entry => entry.phase === 'activation'
      && entry.key === condition.clauseKey);
    if (!clause) return fail('missing-entry', [...at, 'clauseKey'], condition.clauseKey);
    const choice = clause.choices.find(entry => entry.key === condition.choiceKey);
    if (choice?.kind !== 'targets') {
      return fail('option-choice-invalid', [...at, 'choiceKey'], condition.choiceKey);
    }
  }
}

/** 手順が応答できる機会と、その時点で必要な発動元を読む。 */
export const decodeTiming = (conditional: Decoder<EffectDefinition['timing']['conditional']>) =>
  object({
    phases: array(phase), opportunity, conditional: optional(conditional),
    forbidsMonsterResponses: optional(readBoolean),
    responseFieldSource: optional(byPresence('anyOf', object({ anyOf: array(fieldSource) }),
      fieldSource)),
  });
