import type { InstanceId, OccurrenceId, Player } from '../identifiers';

/** 部分登録でも分かっている属性だけを残す。 */
export interface CardAttributes {
  kinds?: readonly ('monster' | 'spell' | 'trap')[];
  monsterTypes?: readonly string[];
  /** 無名枠で、記載していないモンスターの種類を除外できる場合に指定する。 */
  hasCompleteMonsterTypes?: boolean;
  archetypes?: readonly string[];
  race?: string;
  attribute?: string;
  level?: number;
  rank?: number;
  linkArrows?: readonly string[];
}

/** 無名枠と、元の候補が分かっている未確定の抽選結果を区別する。 */
export type CardIdentity =
  | { kind: 'known'; konamiId: number }
  | { kind: 'anonymous'; attributes: CardAttributes }
  | { kind: 'unresolved'; candidates: readonly InstanceId[] };

/** 所有者と個体は、コントロールや領域が変わっても変えない。 */
export interface CardInstance {
  instanceId: InstanceId;
  owner: Player;
  identity: CardIdentity;
}

/** 場を離れる前の発動元を参照するための組。 */
export interface FieldOccurrence {
  readonly instanceId: InstanceId;
  readonly occurrenceId: OccurrenceId;
}

/** スロット番号は各プレイヤーから見た位置。共有の EX 枠は盤面共通の位置で表す。 */
export type FieldSlot =
  | { zone: 'monster'; player: Player; slot: number }
  | { zone: 'spellTrap'; player: Player; slot: number }
  | { zone: 'extraMonster'; slot: number }
  | { zone: 'fieldSpell'; player: Player };

/** ペンデュラムゾーンは魔法＆罠ゾーンの端と同じ場所を占める。 */
export type FieldPlacement = {
  occurrenceId: OccurrenceId;
  controller: Player;
  face: 'up' | 'down';
} & (
  | (Extract<FieldSlot, { zone: 'monster' | 'extraMonster' }> & { position: 'attack' | 'defense' })
  | (Extract<FieldSlot, { zone: 'spellTrap' }> & { position: 'spellTrap' | 'pendulum' })
  | (Extract<FieldSlot, { zone: 'fieldSpell' }> & { position: 'spellTrap' })
);

/** 素材の所在には、重なっている相手の場での個体まで残す。 */
export type Location =
  | FieldPlacement
  | { zone: 'material'; host: FieldOccurrence }
  | { zone: 'hand'; player: Player }
  | { zone: 'deck' | 'graveyard' | 'side'; player: Player }
  | { zone: 'extra'; player: Player; face: 'up' | 'down' }
  | { zone: 'banished'; player: Player | null; face: 'up' | 'down' };

/** 移動や効果の発動を記録した時点での所在。 */
export interface LocatedCard {
  readonly instanceId: InstanceId;
  readonly location: Readonly<Location>;
}
