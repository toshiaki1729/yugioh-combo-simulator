import { OPENING_HAND_SIZE } from '../../core';

/** 残りのデッキの枚数。summarizeOpening の remaining と同じ形。 */
interface RemainingCounts {
  main: number;
  named: number;
  kindOnly: number;
  other: number;
}

/** 初手の画面に出す文言。候補と手札の名前は src/opening の文言をそのまま使う。 */
export const openingScreenMessages = {
  heading: '初手',
  specify: '手札を指定する',
  random: `ランダムに ${OPENING_HAND_SIZE} 枚引く`,
  needsValidDeck: 'デッキの問題を解消すると、初手を作れます',
  needsCardData: 'カードデータの読み込みが終わると、初手を作れます',
  candidatesHeading: 'メインデッキから選ぶ',
  remainingCopies: (copies: number) => `残り ${copies} 枚`,
  addToHand: '手札に加える',
  addToHandLabel: (label: string) => `${label}を手札に加える`,
  pickedHeading: (count: number) => `選んだカード（${count} 枚）`,
  position: (position: number) => `${position} 枚目`,
  notUse: '使わない',
  notUseLabel: (position: number, label: string) => `${position} 枚目の${label}を使わない`,
  remove: '外す',
  removeLabel: (position: number, label: string) => `${position} 枚目の${label}を外す`,
  make: `この ${OPENING_HAND_SIZE} 枚で初手を作る`,
  picksCleared: 'デッキを変更したため、手札の選択を取り消しました',
  made: '初手を作りました',
  currentHeading: '現在の初手',
  earlierVersion: 'この初手は変更前のデッキから作られています',
  method: (method: string) => `作り方: ${method}`,
  remainingMain: ({ main, named, kindOnly, other }: RemainingCounts) =>
    `残りのメインデッキ ${main} 枚（名前あり ${named} 枚・種類だけ ${kindOnly} 枚・その他 ${other} 枚）`,
  extra: (copies: number) => `エクストラデッキ ${copies} 枚`,
  side: (copies: number) => `サイドデッキ ${copies} 枚`,
  redraw: '引き直す',
  useLocked: '手順を入力した後は「使わない」の切り替えができません。すべての手順を取り消すと切り替えられます。',
  /** 今の版の手順をすべて取り消しても、訂正の前の版などに手順が残っているとき。 */
  useLockedByEarlierRevisions: '前の版に手順が残っているため、「使わない」の切り替えはできません。切り替えるときは、初手を作り直してください。',
  remakeWarning: '今のルートを残して、新しいルートを作ります。',
  remake: '作り直す',
  cancelRemake: 'やめる',
};
