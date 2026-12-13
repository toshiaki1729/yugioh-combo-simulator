import type { InstanceId, NodeId, OccurrenceId } from '../identifiers';
import type { FieldOccurrence, FieldPlacement, FieldSlot, LocatedCard, Location } from './cards';
import { stateChecks, type GameState } from './gameState';
import { isEvaluatorAtLeast } from '../history/history';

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

/** 場に残っている登場と、すでに場を離れた登場の ID は再利用できない。 */
export function isFieldOccurrenceAvailable(state: GameState, id: OccurrenceId): boolean {
  return !state.retiredOccurrences?.includes(id)
    && !state.cards.some(({ location }) => isField(location) && location.occurrenceId === id);
}

/** 試算中の手順で同じ個体が再び場に出るときにも、新しい登場の ID を割り当てる。 */
export function createTrialOccurrenceId(state: GameState, nodeId: NodeId, card: InstanceId) {
  let index = 0;
  let id = createFieldOccurrenceId(nodeId, index, card);
  while (!isFieldOccurrenceAvailable(state, id)) {
    index++;
    id = createFieldOccurrenceId(nodeId, index, card);
  }
  return id;
}

/** 表示形式が異なっていても同じ枠を占めるか調べる。 */
export function sharesSlot(left: FieldSlot, right: FieldSlot): boolean {
  if (left.zone !== right.zone) return false;
  if ('player' in left && 'player' in right && left.player !== right.player) return false;
  return !('slot' in left) || ('slot' in right && left.slot === right.slot);
}

/** 裏側表示は守備表示に限り、リンクモンスターは表側攻撃表示に限る。 */
export function permitsMonsterForm({ face, position }: Pick<FieldPlacement, 'face' | 'position'>,
  isLink: boolean | undefined) {
  if (position === 'attack') return face === 'up';
  if (position !== 'defense') return false;
  return isLink === undefined ? undefined : !isLink;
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
export function matchesOccurrence(
  left: FieldOccurrence, right: FieldOccurrence, evaluator = '6',
): boolean {
  return left.occurrenceId === right.occurrenceId
    && (isEvaluatorAtLeast(evaluator, '7') || left.instanceId === right.instanceId);
}

/** 発動後に枠の ID が変わっても、場に残った同じ登場を読み取る。 */
export function findFieldOccurrence(
  state: GameState, reference: FieldOccurrence, evaluator: string,
) {
  return state.cards.find(({ instanceId, location }) => isField(location)
    && matchesOccurrence(
      reference, { instanceId, occurrenceId: location.occurrenceId }, evaluator));
}

/** 場を離れた後も、無効を適用した手順を同じ登場から参照する。 */
export function recordNegationCheck(state: GameState, occurrenceId: OccurrenceId,
  startsAt?: NodeId) {
  state[stateChecks]?.set(occurrenceId, { kind: 'negation', occurrenceId,
    ...(startsAt && { startsAt }) });
}

/** 個体 ID が変わっても、同じ登場に記録した無効を引き継ぐ。 */
export function hasOccurrenceNegation(state: GameState,
  { instanceId, location }: Pick<LocatedCard, 'instanceId' | 'location'>, evaluator: string) {
  if (!isField(location)) return false;
  const { occurrenceId } = location;
  const match = state.negatedEffects.find(({ occurrence }) => matchesOccurrence(
    occurrence, { instanceId, occurrenceId }, evaluator));
  if (!match) return false;
  recordNegationCheck(state, occurrenceId, match.startsAt);
  return true;
}

/** 場の所在を保持する参照が同じ登場を指すかを確かめる。 */
export function matchesLocatedOccurrence(left: LocatedCard, right: LocatedCard,
  evaluator: string) {
  return isField(left.location) && isField(right.location) && matchesOccurrence(
    { instanceId: left.instanceId, occurrenceId: left.location.occurrenceId },
    { instanceId: right.instanceId, occurrenceId: right.location.occurrenceId }, evaluator);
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
