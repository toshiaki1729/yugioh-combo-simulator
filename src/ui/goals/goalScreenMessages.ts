import { goalMessages, MAX_INTERRUPTION_LENGTH } from '../../moves';

/** 目標と比較の欄、枝のメモ（妨害の内訳・停止・マスカン候補）に出す文言。 */
export const goalScreenMessages = {
  heading: '目標と比較',
  goalsHeading: goalMessages.headings.goals,
  noGoals: 'まだ目標はありません',
  addTier: '段階を追加する',
  tierName: '段階の名前',
  /** 3 つ目からの段階の名前の初期値。1 つ目と 2 つ目は「理想」「妥協」。 */
  tierDefault: (number: number) => `段階 ${number}`,
  moveUp: '上へ',
  moveDown: '下へ',
  /** 同じボタンが段階ごとに並ぶため、どの段階の操作かを名前に添える。 */
  moveUpLabel: (tier: string) => `上へ（${tier}）`,
  moveDownLabel: (tier: string) => `下へ（${tier}）`,
  removeTier: 'この段階を外す',
  removeTierLabel: (tier: string) => `この段階を外す（${tier}）`,
  tierGroup: (tier: string) => `段階「${tier}」`,
  addCondition: '条件を追加する',
  addConditionLabel: (tier: string) => `条件を追加する（${tier}）`,
  addAlternative: '候補を追加する',
  addAlternativeLabel: (tier: string, number: number) => `候補を追加する（${tier}の条件 ${number}）`,
  any: goalMessages.any,
  /** 条件の見出し。候補が 2 つ以上ある条件には「どれか 1 つ」を添える。 */
  conditionName: (number: number, isAny: boolean) =>
    (isAny ? `条件 ${number}（${goalMessages.any}）` : `条件 ${number}`),
  removeCondition: 'この条件を外す',
  removeConditionLabel: (tier: string, number: number) =>
    `この条件を外す（${tier}の条件 ${number}）`,
  removeAlternative: '外す',
  removeAlternativeLabel: (alternative: string) => `外す（${alternative}）`,
  zone: '領域',
  zones: goalMessages.zones,
  count: goalMessages.count,
  countInvalid: '枚数は 1 以上の整数で入力してください。',
  /** カード検索の結果の行に置く、目標に加えるボタン。 */
  addCard: '追加する',
  addCardLabel: (name: string) => `追加する（${name}）`,
  cancel: 'やめる',
  /** 目標の 1 つの候補。枚数が 1 枚のときは書かない。 */
  alternative: (name: string, zone: string, count: number) =>
    (count > 1 ? `${name}（${zone}・${count} 枚）` : `${name}（${zone}）`),
  goalsChanged: '目標を変えました',
  /** 着地点の目標の結果の下に、届かなかった段階の条件を開いて見せる。 */
  unmetHeading: '足りない条件',
  unmetTier: (tier: string) => `${tier}:`,
  undecidableAlternative: (text: string, reason: string) => `${text}: ${reason}`,
  notesHeading: 'この枝のメモ',
  breakdown: goalMessages.headings.interruptions,
  breakdownHint: (count: number) =>
    `${MAX_INTERRUPTION_LENGTH} 文字まで書けます（今 ${count} 文字）`,
  saveBreakdown: '妨害の内訳を記録する',
  /** 書きかけの内訳が、記録した内訳と違うときに欄の説明に添える。 */
  breakdownUnsaved: 'この内訳はまだ記録していません',
  breakdownSaved: '妨害の内訳を記録しました',
  breakdownNeedsLanding: '妨害の内訳は、着地点を記録すると書けます',
  stop: 'この枝をここで止める',
  stopReason: '止める理由（任意）',
  confirmStop: '止める',
  stopped: goalMessages.stopped,
  stopReasonText: (reason: string) => `理由: ${reason}`,
  resume: '停止を解除する',
  /** 止めた枝の手順の一覧に出す、手順を変えられない理由と、続け方。 */
  stoppedMoves: 'この枝は止めているため、手順を変えたり、ここから分岐したりできません。続けるときは、「この枝のメモ」の「停止を解除する」を押してください。',
  stopSaved: 'この枝を止めました',
  resumeSaved: '停止を解除しました',
  mark: 'マスカン候補にする',
  unmark: 'マスカン候補を外す',
  marked: goalMessages.mark,
  markSaved: 'マスカン候補にしました',
  unmarkSaved: 'マスカン候補を外しました',
  /** 応答できる時点の行に出す、その時点から分かれた枝に付けた印。 */
  markedPoint: (names: readonly string[]) => `${goalMessages.mark}: ${names.join('・')}`,
};
