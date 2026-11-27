import type { CardData } from '../../carddb';

/** カード検索の画面に出す文言。 */
export const cardSearchMessages = {
  label: 'カード名で検索',
  loading: 'カードデータを読み込んでいます',
  noMatch: '該当するカードが見つかりません',
  resultCount: (count: number) => `${count} 件見つかりました`,
  hasEffectDefinitions: '効果の定義あり',
  hasNoEffectDefinitions: '効果の定義なし（手動処理）',
  cardId: (konamiId: number) => `CID ${konamiId}`,
};

/** カードの種類ごとの表示名。 */
export const cardKindLabels: Record<CardData['kinds'][0], string> = {
  monster: 'モンスター',
  spell: '魔法',
  trap: '罠',
};
