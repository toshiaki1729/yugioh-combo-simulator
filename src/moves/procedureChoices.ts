import {
  EXTRA_MONSTER_ZONE_COUNT, MAIN_MONSTER_ZONE_COUNT, SPELL_TRAP_ZONE_COUNT, readCardProperties,
  checkReservedInstance, sharesSlot, type FieldSlot, type GameState, type InstanceId,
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
  const data = card.identity.kind === 'known' ? session.getCard(card.identity.konamiId) : undefined;
  return data?.kinds[0] === 'spell' && data.property === 'field' ? 'fieldSpell' : 'spellTrap';
}

/** 選んだ素材が離れた後の空き枠。エクストラモンスターゾーンは相手と共有する。 */
export function listProcedureSlots(session: RouteSession, kind: ProcedureKind, card: Card,
  materials: readonly InstanceId[] = []) {
  let slots: FieldSlot[];
  if (kind === 'spellTrapSet') {
    slots = [{ zone: 'fieldSpell', player: 'self' }];
    if (getSetZone(session, card) === 'spellTrap') {
      slots = Array.from({ length: SPELL_TRAP_ZONE_COUNT },
        (_, slot) => ({ zone: 'spellTrap', player: 'self', slot }));
    }
  } else {
    slots = Array.from({ length: MAIN_MONSTER_ZONE_COUNT },
      (_, slot) => ({ zone: 'monster', player: 'self', slot }));
    if (kind !== 'normal' && kind !== 'monsterSet') {
      slots.push(...Array.from({ length: EXTRA_MONSTER_ZONE_COUNT },
        (_, slot) => ({ zone: 'extraMonster' as const, slot })));
    }
  }
  const occupied = session.state.cards.flatMap(({ instanceId, location }) =>
    'occurrenceId' in location && !materials.includes(instanceId) ? [location] : []);
  return slots.filter(slot => !occupied.some(location => sharesSlot(location, slot)));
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
