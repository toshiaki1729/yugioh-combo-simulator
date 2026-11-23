import { array, byPresence, literals, object, optional, uniqueArray } from '../decoding/decoder';
import type { Decoder } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { face, phase } from '../decoding/vocabulary';
import type { EffectDefinition } from './definitions';

/** 発動時と解決時に必要なフィールドの領域を共通の形式で読む。 */
export const fieldZones = uniqueArray(
  literals('monster', 'extraMonster', 'fieldSpell', 'spellTrap'), zone => zone);

const activations = ['open', 'trigger', 'response', 'linkResponse'] as const;
const opportunities = uniqueArray(literals(...activations), value => value);
const single = literals(...activations, 'continuous', 'procedure');
const opportunity: Decoder<EffectDefinition['timing']['opportunity']> = (input, path = []) => {
  if (!Array.isArray(input)) return single(input, path);
  return input.length ? opportunities(input, path) : fail('invalid-choice', path,
    activations.join('・'));
};

const fieldSource = object({ zones: fieldZones, face: optional(face) });

/** 手順が応答できる機会と、その時点で必要な発動元を読む。 */
export const decodeTiming = object({
  phases: array(phase), opportunity,
  responseFieldSource: optional(byPresence('anyOf', object({ anyOf: array(fieldSource) }),
    fieldSource)),
});
