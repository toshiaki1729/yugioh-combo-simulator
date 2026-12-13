import type { Location, MoveCause, MoveReason } from '../../src/core';

function field<const Placement extends Omit<Extract<Location, { occurrenceId: string }>, 'occurrenceId'>>(
  placement: Placement,
): Placement & { occurrenceId: 'occurrence:audit' } {
  return { ...placement, occurrenceId: 'occurrence:audit' };
}

const owner = { player: 'self' } as const;
const controller = { controller: 'self' } as const;
const main = { ...owner, ...controller, zone: 'monster', slot: 0 } as const;
const shared = { ...controller, zone: 'extraMonster', slot: 0 } as const;
const spellTrap = { ...owner, ...controller, zone: 'spellTrap', slot: 0, position: 'spellTrap' } as const;
const fieldSpell = { ...owner, ...controller, zone: 'fieldSpell', position: 'spellTrap' } as const;

export const locations = {
  hand: { ...owner, zone: 'hand' },
  deck: { ...owner, zone: 'deck' },
  graveyard: { ...owner, zone: 'graveyard' },
  side: { ...owner, zone: 'side' },
  extraUp: { ...owner, zone: 'extra', face: 'up' },
  extraDown: { ...owner, zone: 'extra', face: 'down' },
  banishedUp: { ...owner, zone: 'banished', face: 'up' },
  banishedDown: { ...owner, zone: 'banished', face: 'down' },
  mainUp: field({ ...main, face: 'up', position: 'attack' }),
  mainDown: field({ ...main, face: 'down', position: 'defense' }),
  sharedUp: field({ ...shared, face: 'up', position: 'attack' }),
  sharedDown: field({ ...shared, face: 'down', position: 'defense' }),
  spellTrapUp: field({ ...spellTrap, face: 'up' }),
  spellTrapDown: field({ ...spellTrap, face: 'down' }),
  fieldSpellUp: field({ ...fieldSpell, face: 'up' }),
  fieldSpellDown: field({ ...fieldSpell, face: 'down' }),
  pendulum: field({ ...spellTrap, face: 'up', position: 'pendulum' }),
  material: { zone: 'material', host: { instanceId: 'instance:host', occurrenceId: 'occurrence:host' } },
} as const satisfies Record<string, Location>;

export type ZoneCase = keyof typeof locations;
export type MoveCell = { reason: MoveReason; from: ZoneCase; to: ZoneCase; cause: MoveCause | undefined };
export const zones = Object.keys(locations) as ZoneCase[];
export const causes = ['cost', 'effect', 'rule', 'summonMaterial', undefined] as const;

const monsterZones = ['mainUp', 'mainDown', 'sharedUp', 'sharedDown'] as const;
const spellTrapZones = ['spellTrapUp', 'spellTrapDown', 'pendulum'] as const;
const fieldZones = [...monsterZones, ...spellTrapZones, 'fieldSpellUp', 'fieldSpellDown'] as const;
const banishedZones = ['banishedUp', 'banishedDown'] as const;
const canBeChosenByEffect = zones.filter(zone => zone !== 'side');

// Q&A 62・21715、ホルスの先導－ハーピとオーバーレイ・ネットワークの補足。
export const addToHandRedirectOrigins = ['graveyard', ...banishedZones, 'material'] as const;

type RuleRectangle = {
  from: readonly ZoneCase[];
  to: readonly ZoneCase[];
  onlyEffect?: true;
};

// この表は移動理由の範囲を示す。個別の効果・手順が個体を選べるかは別の判定になる。
export const moveReasonRules = {
  // B18・P04、ルールブック p.40。置換の指定がない場合の手札を捨てる処理。
  discard: [{ from: ['hand'], to: ['graveyard'] }],
  // B07・B09・B13・B32、スワローズ・カウリー、真竜導士マジェスティＭの補足。
  release: [
    { from: ['hand', ...monsterZones, 'spellTrapUp', 'spellTrapDown'], to: ['graveyard'] },
    { from: monsterZones, to: ['extraUp'] },
  ],
  // B04・B05・B13・B32、ドラゴニックＤ、Q&A 23996。EXデッキ内については後述。
  destroy: [
    { from: [...fieldZones, 'hand', 'deck'], to: ['graveyard'] },
    { from: fieldZones, to: ['extraUp'] },
  ],
  // B13・B31・B32・P01、ルールブック p.42。出発地は効果や手順で指定される。
  send: [
    { from: canBeChosenByEffect, to: ['graveyard'] },
    { from: fieldZones, to: ['extraUp'] },
  ],
  // B09–B13・P06、剣闘獣ガイザレスの補足、Q&A 7085。
  material: [
    { from: canBeChosenByEffect, to: ['graveyard', 'material', 'deck', ...banishedZones] },
    { from: fieldZones, to: ['extraUp'] },
    { from: canBeChosenByEffect, to: ['extraDown'] },
  ],
  // B30・P17・P18・Q&A 62。選択できるＥＸデッキのモンスターは裏側でＥＸデッキに戻る。
  // Q&A 21603 の表側ＥＸデッキにある融合・Ｓ・Ｘ／Ｐモンスターは選べない。
  addToHand: [
    { from: canBeChosenByEffect, to: ['hand'] },
    { from: addToHandRedirectOrigins, to: ['extraDown'] },
  ],
  // P01・P05・P06、ルールブック p.42。既に除外されているカードは再び除外しない。
  banish: [
    { from: canBeChosenByEffect.filter(zone => zone !== 'banishedUp' && zone !== 'banishedDown'),
      to: banishedZones },
  ],
  // B04・B14・B16・B31・X07、アスポート、ドレミコード・エレガンス。
  // EXモンスターゾーンの使用可否は別の判定になる。
  place: [
    { from: monsterZones, to: monsterZones },
    { from: canBeChosenByEffect, to: [...spellTrapZones, 'fieldSpellUp', 'fieldSpellDown', 'deck'] },
    { from: canBeChosenByEffect, to: ['extraUp'], onlyEffect: true },
  ],
  // B30・P06・P19、亜空間物質回送装置と聖騎士と聖剣の巨城の補足、Q&A 20754・23241。
  return: [
    { from: canBeChosenByEffect, to: ['hand', 'deck', 'extraDown'] },
    { from: banishedZones, to: ['graveyard', 'mainUp', 'mainDown', ...spellTrapZones, 'fieldSpellUp'] },
  ],
} satisfies Record<MoveReason, readonly RuleRectangle[]>;

export function isPermittedByReason({ reason, from, to, cause }: MoveCell): boolean {
  const rectangles: readonly RuleRectangle[] = moveReasonRules[reason];
  return rectangles.some(rectangle => rectangle.from.includes(from) && rectangle.to.includes(to)
    && (!rectangle.onlyEffect || cause === 'effect'));
}
