import { array, literals, object, optional, readBoolean, readPositive }
  from '../decoding/decoder';
import type { Decoder } from '../decoding/decoder';
import { face } from '../decoding/vocabulary';
import { decodeCardAttributes, zone } from '../state/decodeCards';
import type { Selector } from './definitions';

/** 選択範囲を表す条件を読む。 */
export const decodeSelector: Decoder<Selector> = object({
  zones: array(zone), side: literals('actor', 'other', 'either'),
  attributes: optional(decodeCardAttributes), konamiIds: optional(array(readPositive)),
  maxLevel: optional(readPositive), face: optional(face), forEffectNegation: optional(readBoolean),
  excludedKonamiIds: optional(array(readPositive)),
  relation: optional(literals('effectSource', 'itsMaterial', 'triggerSource', 'declaredName')),
});
