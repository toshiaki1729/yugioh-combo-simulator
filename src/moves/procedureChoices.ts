import {
  EXTRA_MONSTER_ZONE_COUNT, MAIN_MONSTER_ZONE_COUNT, SPELL_TRAP_ZONE_COUNT, readCardProperties,
  getKnownSpellTrapSetZone,
  checkReservedInstance, sharesSlot, type FieldSlot, type GameState, type InstanceId, type Player,
} from '../core';
import type { RouteSession } from './routeSession';

/** 召喚方法・セットする種類ごとに、プレイヤーが指定できる値を分ける。 */
export type ProcedureKind = 'normal' | 'monsterSet' | 'spellTrapSet' | 'synchro' | 'xyz' | 'link';
type Card = GameState['cards'][number];

const oneTributeLevel = 5;
const twoTributeLevel = 7;
const lowLevelTributes = 0;
const middleLevelTributes = 1;
const highLevelTributes = 2;

/** 手順の種類で決まる召喚元・セット元と個体の所在を照合する。 */
export function matchesProcedureSource(session: RouteSession, kind: ProcedureKind, card: Card) {
  const isHand = kind === 'normal' || kind === 'monsterSet' || kind === 'spellTrapSet';
  if (card.location.zone !== (isHand ? 'hand' : 'extra') || card.location.player !== 'self') {
    return false;
  }
  const { isMonster } = readCardProperties(card.identity, session.catalog);
  return kind === 'spellTrapSet' ? isMonster !== true : isMonster !== false;
}

/** 初手で使わないと決めた手札を除き、個体ごとに提示する。 */
export function listProcedureCards(session: RouteSession, kind: ProcedureKind) {
  return session.state.cards.filter(card => matchesProcedureSource(session, kind, card)
    && !(card.location.zone === 'hand'
      && checkReservedInstance(session.state, card.instanceId, [], 'reserved-hand-choice')));
}

/** 素材やリリースに選べる自分の場のモンスターを個体ごとに返す。 */
export function listProcedureMaterials(session: RouteSession) {
  return session.state.cards.filter(card => isProcedureMaterial(card)
    && !checkReservedInstance(session.state, card.instanceId, [], 'reserved-summon-material'));
}

/** コントロールを得た相手のモンスターも、素材にできる所在に含める。 */
export function isProcedureMaterial({ location }: Card) {
  return (location.zone === 'monster' || location.zone === 'extraMonster')
    && location.controller === 'self';
}

/** 通常召喚・セットの既定のリリース数。レベル不明なら数を確定しない。 */
export function getTributeCount(session: RouteSession, card: Card) {
  const data = card.identity.kind === 'known' ? session.getCard(card.identity.konamiId) : undefined;
  const level = data?.level ?? readCardProperties(card.identity, session.catalog).attributes?.level;
  if (level === undefined) return undefined;
  if (level >= twoTributeLevel) return highLevelTributes;
  return level >= oneTributeLevel ? middleLevelTributes : lowLevelTributes;
}

/** フィールド魔法のセット先はカードデータの分類で決まる。 */
export function getSetZone(session: RouteSession, card: Card) {
  const zone = getKnownSpellTrapSetZone(card.identity, session.catalog);
  if (zone) return zone;
  const data = card.identity.kind === 'known' ? session.getCard(card.identity.konamiId) : undefined;
  return data?.kinds[0] === 'spell' && data.property === 'field' ? 'fieldSpell' : 'spellTrap';
}

/** 選んだ素材が離れた後の空き枠。エクストラモンスターゾーンは相手と共有する。 */
export function listProcedureSlots(session: RouteSession, kind: ProcedureKind, card: Card,
  materials: readonly InstanceId[] = []) {
  const zones: FieldSlot['zone'][] = ['monster'];
  if (kind === 'spellTrapSet') return listOpenFieldSlots(session.state,
    [getSetZone(session, card)], 'self', materials);
  if (kind !== 'normal' && kind !== 'monsterSet') zones.push('extraMonster');
  return listOpenFieldSlots(session.state, zones, 'self', materials);
}

/** 場に残るカードだけが占める枠を除き、指定した側の移動先を列挙する。 */
export function listOpenFieldSlots(state: GameState, zones: readonly FieldSlot['zone'][],
  player: Player, leaving: readonly InstanceId[], includeFullZone = false) {
  const sizes = { monster: MAIN_MONSTER_ZONE_COUNT, extraMonster: EXTRA_MONSTER_ZONE_COUNT,
    spellTrap: SPELL_TRAP_ZONE_COUNT };
  const slots: FieldSlot[] = [];
  for (const zone of zones) {
    if (zone === 'fieldSpell') slots.push({ zone, player });
    else for (let slot = 0; slot < sizes[zone]; slot++) {
      slots.push(zone === 'extraMonster' ? { zone, slot } : { zone, slot, player });
    }
  }
  const occupied = state.cards.flatMap(({ instanceId, location }) =>
    'occurrenceId' in location && !leaving.includes(instanceId) ? [location] : []);
  const open = slots.filter(slot => !occupied.some(location => sharesSlot(location, slot)));
  return includeFullZone && !open.length ? slots : open;
}

const attack = { face: 'up', position: 'attack' } as const;
const faceUp = [attack, { face: 'up', position: 'defense' }] as const;
const positions = {
  normal: [attack], link: [attack], synchro: faceUp, xyz: faceUp,
  monsterSet: [{ face: 'down', position: 'defense' }],
  spellTrapSet: [{ face: 'down', position: 'spellTrap' }],
} as const;

/** 各手順で指定できる表裏・表示形式。 */
export function listProcedurePositions<K extends ProcedureKind>(kind: K) {
  return positions[kind];
}
