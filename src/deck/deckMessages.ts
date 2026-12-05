import { deckLimits, type DeckSection } from './deckRules';
import type { RulesContext } from '../core';

const { minimumMain, maximumMain, maximumExtraOrSide, maximumSameName } = deckLimits;

/** 登録内容と問題を表示するときに使う文言。 */
export const deckMessages = {
  sections: { main: 'メインデッキ', extra: 'エクストラデッキ', side: 'サイドデッキ' },
  cardById: (konamiId: number) => `カード（CID ${konamiId}）`,
  slot: (slotIndex: number) => `種類だけの枠（${slotIndex + 1} 番目）`,
  copyLimitPolicy(context: RulesContext) {
    if (context.format === 'MD') {
      return '同名カードの通常の枚数上限を確認します。マスターデュエルの禁止・制限への適合は未確認です。';
    }
    if (!context.effectiveDate) {
      return '同名カードの通常の枚数上限を確認します。紙の OCG の禁止・制限への適合は未確認です。';
    }
    return `リストの指定がないため、同梱の紙の OCG リスト（${context.effectiveDate} 適用）で、登録したカードの枚数を確認します。`;
  },
  problems: {
    'unknown-card': (konamiId: number) => `CID ${konamiId} のカードがカードデータに見つかりません。`,
    'duplicate-entry': (name: string, section: DeckSection) =>
      `${deckMessages.sections[section]}に「${name}」が重複して登録されています。`,
    'invalid-count': (label: string) => `「${label}」の枚数には 1 以上の整数を入力してください。`,
    'same-name-limit': (name: string, copies: number, maximum: number = maximumSameName) =>
      `「${name}」は ${maximum} 枚までです（現在 ${copies} 枚）。`,
    'wrong-section': (name: string, section: DeckSection) =>
      `「${name}」は${deckMessages.sections[section]}に入れられません。`,
    'unknown-monster-type': (name: string) =>
      `「${name}」はカードデータでモンスターの種類を確認できないため、エクストラデッキに入れられません。`,
    'md-side-deck': () => 'マスターデュエルではサイドデッキを使えません。',
    'full-main-size': (copies: number) =>
      `メインデッキは ${minimumMain}〜${maximumMain} 枚にしてください（現在 ${copies} 枚）。`,
    'partial-main-size': () =>
      `メインデッキの枚数には ${minimumMain}〜${maximumMain} の整数を入力してください。`,
    'registered-over-size': (registered: number, size: number) =>
      `メインデッキの登録枚数（${registered} 枚）が、メインデッキの枚数（${size} 枚）を超えています。`,
    'section-size-limit': (section: DeckSection, copies: number) =>
      `${deckMessages.sections[section]}は ${maximumExtraOrSide} 枚までです（現在 ${copies} 枚）。`,
    'slot-in-full-deck': (label: string) =>
      `「${label}」は「一部のカードだけ登録する」を選んだときのみ使えます。`,
  },
};
