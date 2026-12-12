import { array, literals, object, optional, readString, variants, type Decoder }
  from '../decoding/decoder';
import { duration, summonMethod } from '../decoding/vocabulary';
import type { RestrictionDefinition, Selector } from './definitions';
import { decodeSelector } from './decodeSelector';
import { fieldZones } from './decodeTiming';

/** 禁止する行為と例外・有効期間を読む。 */
export const decodeRestrictionDefinition: Decoder<RestrictionDefinition> = variants('action', {
  key: readString, forbidden: decodeSelector, exceptAny: optional(array(decodeSelector)),
  sourceZones: optional(fieldZones), affectedSide: optional(literals('actor', 'other')),
  starts: literals('activation', 'application', 'fieldEntry'), duration,
}, { summon: { methods: optional(array(summonMethod)) },
  activate: { appliesTo: optional(literals('target')) },
  move: { to: optional(literals('hand')) } });

/** 無効にならずに解決した時点から、戦闘時にだけ適用する制約。 */
export interface BattleRestriction {
  action: 'attack';
  except: Selector;
  starts: 'application';
  duration: 'endOfTurn';
  evidenceId: string;
  sourceText: string;
}

/** 攻撃宣言の制約はメインフェイズの行動を制限しない。 */
export const decodeBattleRestriction: Decoder<BattleRestriction> = object({
  action: literals('attack'), except: decodeSelector, starts: literals('application'),
  duration: literals('endOfTurn'), evidenceId: readString, sourceText: readString,
});
