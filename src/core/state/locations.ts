import type { InstanceId, NodeId, OccurrenceId } from '../identifiers';
import type { FieldOccurrence, FieldPlacement, FieldSlot, Location } from './cards';

/** 各プレイヤーのメインモンスターゾーンの数。 */
export const MAIN_MONSTER_ZONE_COUNT = 5;
/** 両プレイヤーが共有するエクストラモンスターゾーンの数。 */
export const EXTRA_MONSTER_ZONE_COUNT = 2;
/** 両端のペンデュラムゾーンを含む魔法＆罠ゾーンの数。 */
export const SPELL_TRAP_ZONE_COUNT = 5;

/** 同じ手順で同じ個体が複数回場に出ても、登場順で識別する。 */
export function createFieldOccurrenceId(
  nodeId: NodeId, entryIndex: number, instanceId: InstanceId,
): OccurrenceId {
  return `occurrence:${JSON.stringify([nodeId, entryIndex, instanceId])}`;
}

/** 場にいる間だけ存在する位置情報を判別する。 */
export function isField(location: Location): location is FieldPlacement {
  return 'occurrenceId' in location;
}

/** 表示形式が異なっていても同じ枠を占めるか調べる。 */
export function sharesSlot(left: FieldSlot, right: FieldSlot): boolean {
  if (left.zone !== right.zone) return false;
  if ('player' in left && 'player' in right && left.player !== right.player) return false;
  return !('slot' in left) || ('slot' in right && left.slot === right.slot);
}

/** コントローラーと枠の範囲を照合する。枠は 0 始まり。 */
export function isValidPlacement(field: FieldPlacement): boolean {
  if ('player' in field && field.player !== field.controller) return false;
  if (field.zone === 'fieldSpell') return true;
  const counts = {
    monster: MAIN_MONSTER_ZONE_COUNT, extraMonster: EXTRA_MONSTER_ZONE_COUNT,
    spellTrap: SPELL_TRAP_ZONE_COUNT,
  };
  if (!Number.isInteger(field.slot) || field.slot < 0 || field.slot >= counts[field.zone]) {
    return false;
  }
  return field.position !== 'pendulum'
    || (field.face === 'up' && (field.slot === 0 || field.slot === SPELL_TRAP_ZONE_COUNT - 1));
}

/** 重ね先を、同じ個体の過去の登場と区別する。 */
export function matchesOccurrence(left: FieldOccurrence, right: FieldOccurrence): boolean {
  return left.instanceId === right.instanceId && left.occurrenceId === right.occurrenceId;
}

/** 所在の全項目を照合する。JSON のキー順は所在の一部ではない。 */
export function matchesLocation(left: Location, right: Location): boolean {
  if (left.zone !== right.zone) return false;
  if (isField(left) && isField(right)) {
    return sharesSlot(left, right) && left.controller === right.controller
      && left.face === right.face && left.position === right.position
      && left.occurrenceId === right.occurrenceId;
  }
  if (left.zone === 'material' && right.zone === 'material') {
    return matchesOccurrence(left.host, right.host);
  }
  return 'player' in left && 'player' in right && left.player === right.player
    && (!('face' in left) || ('face' in right && left.face === right.face));
}
