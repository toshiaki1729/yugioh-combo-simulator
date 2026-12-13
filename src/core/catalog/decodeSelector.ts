import { array, literals, object, optional, readBoolean, readPositive }
  from '../decoding/decoder';
import type { Decoder } from '../decoding/decoder';
import { face, strings } from '../decoding/vocabulary';
import { decodeCardAttributes, zone } from '../state/decodeCards';
import type { Selector } from './definitions';

/** 選択範囲を表す条件を読む。 */
export const decodeSelector: Decoder<Selector> = object({
  zones: array(zone), side: literals('actor', 'other', 'either'),
  attributes: optional(decodeCardAttributes), konamiIds: optional(array(readPositive)),
  minLevel: optional(readPositive), maxLevel: optional(readPositive),
  face: optional(face),
  forEffectNegation: optional<boolean | 'effectMonster'>((input, path) =>
    input === 'effectMonster' ? { ok: true, value: input } : readBoolean(input, path)),
  excludedKonamiIds: optional(array(readPositive)),
  forPositionChange: optional(readBoolean), faceUpWhenPublic: optional(readBoolean),
  canNormalSummon: optional(readBoolean),
  spellTrapSetZone: optional(literals('fieldSpell', 'spellTrap')),
  excludeNamesInOwnGraveyard: optional(readBoolean), archetypeGroups: optional(array(strings)),
  relation: optional(literals('effectSource', 'itsMaterial', 'triggerSource', 'declaredName')),
});
