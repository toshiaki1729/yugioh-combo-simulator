import type {
  CardAttributes, CardIdentity, CardInstance, FieldOccurrence, FieldPlacement,
  FieldSlot, LocatedCard, Location,
} from './cards';
import type { Decoder } from '../decoding/decoder';
import {
  array, literals, nullable, object, optional, readBoolean, readCount, readPositive,
  readString, variants,
} from '../decoding/decoder';
import { face, instanceId, occurrenceId, player, strings } from '../decoding/vocabulary';

/** 無名枠について分かっている属性を読む。 */
const decodeCardAttributes: Decoder<CardAttributes> = object({
  kinds: optional(array(literals('monster', 'spell', 'trap'))), monsterTypes: optional(strings),
  hasCompleteMonsterTypes: optional(readBoolean),
  archetypes: optional(strings), race: optional(readString), attribute: optional(readString),
  level: optional(readCount), rank: optional(readCount), linkArrows: optional(strings),
});

/** 名前の判明・未登録・抽選結果の未確定を区別する。 */
const decodeCardIdentity: Decoder<CardIdentity> = variants('kind', {}, {
  known: { konamiId: readPositive }, anonymous: { attributes: decodeCardAttributes },
  unresolved: { candidates: array(instanceId) },
});

const cardFields = { instanceId, owner: player, identity: decodeCardIdentity };
/** 個体ごとの識別子・所有者・種類を読む。 */
const decodeCardInstance: Decoder<CardInstance> = object(cardFields);
/** 場に出たときの識別子を、個体の識別子と組にして読む。 */
const decodeFieldOccurrence: Decoder<FieldOccurrence> = object({ instanceId, occurrenceId });
const slotFields = {
  monster: { player, slot: readCount }, extraMonster: { slot: readCount },
  spellTrap: { player, slot: readCount }, fieldSpell: { player },
};
/** 領域に応じて枠の位置とプレイヤーを読む。 */
const decodeFieldSlot: Decoder<FieldSlot> = variants('zone', {}, slotFields);
const monsterPosition = literals('attack', 'defense');
const field = { occurrenceId, controller: player, face };
const placements = {
  monster: { ...field, ...slotFields.monster, position: monsterPosition },
  extraMonster: { ...field, ...slotFields.extraMonster, position: monsterPosition },
  spellTrap: { ...field, ...slotFields.spellTrap, position: literals('spellTrap', 'pendulum') },
  fieldSpell: { ...field, ...slotFields.fieldSpell, position: literals('spellTrap') },
};
/** 効果の指示で移動するエクストラモンスターゾーンの枠を読む。 */
const decodeExtraMonsterPlacement = object({
  zone: literals('extraMonster'), ...placements.extraMonster,
});
/** 場の枠に応じた表示形式とコントローラーを読む。 */
const decodeFieldPlacement: Decoder<FieldPlacement> = variants('zone', {}, placements);
const nonHandZones = {
  ...placements, material: { host: decodeFieldOccurrence }, deck: { player },
  graveyard: { player }, side: { player }, extra: { player, face },
  banished: { player: nullable(player), face },
};
const zoneFields = { ...nonHandZones, hand: { player } };
const zone = literals(...Object.keys(zoneFields) as (keyof typeof zoneFields)[]);
/** 領域に応じて所在を読み、素材の重ね先を保つ。 */
const decodeLocation: Decoder<Location> = variants('zone', {}, zoneFields);
/** 操作を記録した時点の個体の所在を読む。 */
const decodeLocatedCard: Decoder<LocatedCard> = object({ instanceId, location: decodeLocation });

export {
  cardFields, decodeCardAttributes, decodeCardIdentity, decodeCardInstance,
  decodeExtraMonsterPlacement, decodeFieldOccurrence,
  decodeFieldPlacement, decodeFieldSlot, decodeLocatedCard, decodeLocation, nonHandZones, zone,
};
