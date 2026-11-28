import type vocabulary from './vocabulary.json';

/** 日本語のカードデータに保存する、確認できた属性。 */
export interface CardData {
  konamiId: number;
  name: string;
  kana?: string;
  kinds: readonly [keyof typeof vocabulary.kinds];
  monsterTypes?: readonly (keyof typeof vocabulary.monsterTypes)[];
  hasCompleteMonsterTypes?: boolean;
  race?: keyof typeof vocabulary.races;
  attribute?: keyof typeof vocabulary.attributes;
  level?: number;
  rank?: number;
  linkArrows?: readonly (keyof typeof vocabulary.linkArrows)[];
  property?: keyof typeof vocabulary.spellProperties | keyof typeof vocabulary.trapProperties;
}

/** 生成日時は、このデータから作る定義の版にも使う。 */
export interface CardDbFile {
  version: number;
  generatedAt: string;
  specialSummonList?: { checkedAt: string; count: number } | null;
  cards: readonly CardData[];
}
