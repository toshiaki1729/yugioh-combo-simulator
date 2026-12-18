import { goalMessages } from '../../moves';

/** 無誘発ルートとの比較の画面に出す文言。見出しは src/moves の goalMessages と共用する。 */
export const comparisonScreenMessages = {
  heading: '無誘発ルートと比べる',
  compare: '無誘発ルートと比べる',
  /** 同じボタンが枝ごとに並ぶため、どの枝を比べるかを名前に添える。 */
  compareLabel: (name: string) => `無誘発ルートと比べる（${name}）`,
  noBranches: 'まだ比べる枝はありません',
  comparisonHeading: (name: string) => `${name}と無誘発ルートの比較`,
  /** 無誘発ルートのほかの枝から分かれた枝を、分かれた元の枝と比べる。 */
  compareParent: '分岐元の枝と比べる',
  compareParentLabel: (name: string, parent: string) => `分岐元の枝「${parent}」と比べる（${name}）`,
  parentComparisonHeading: (name: string, parent: string) => `${name}と分岐元の枝「${parent}」の比較`,
  /** 比べている側の枝と版。着地点を記録したときに固定した版。 */
  comparedRevision: (name: string, revision: string | undefined) =>
    (revision ? `比較対象の枝: ${name}（${revision}）` : `比較対象の枝: ${name}`),
  parentChanged: 'この枝の着地点を記録した後に、分岐元の枝が変わりました。比べているのは、着地点を記録したときの分岐元の枝です。',
  /** 片側の着地点に、手動処理で記録した手があるとき。 */
  manualSide: (name: string, count: number) => `${name}には、手動処理で記録した手が ${count} 手あります。`,
  close: '比較を閉じる',
  headings: goalMessages.headings,
  baselineChanged: 'この枝の着地点を記録した後に、無誘発ルートが変わりました。比べているのは、着地点を記録したときの無誘発ルートです。',
  unavailable: '記録を読み取れません',
  unknownEffect: '効果名を確認できません',
  unknownSource: '発生元が不明な効果',
  unknownParent: '名前を確認できません',
  sideLabels: (name: string, labels: string[]) => `${name}（${labels.join('・')}）`,
  baseline: '無誘発ルート',
  blocked: 'この枝の今の版は確かめ直しが必要なため、着地点がありません。',
  previousLanding: '前の版の着地点（今の着地点ではありません）',
  previousGoal: (summary: string) => `前の版の着地点の目標: ${summary}`,
  /** 前の版の着地点に記録した結果が無く（目標を後から決めた）、今の目標で判定したとき。 */
  previousGoalNow: (summary: string) => `前の版の着地点の目標（今の目標で判定）: ${summary}`,
  /** 片方の着地点が無い・記録が無いため、比べられない値。 */
  unknown: {
    stopped: '分かりません（止めた枝）',
    blocked: '分かりません（確かめ直しが必要）',
    editing: '分かりません（着地点を記録していません）',
    landed: '記録されていません',
  },
  noGoals: '目標を決めていません',
  noBreakdown: 'まだ書いていません',
  none: 'なし',
  noDifference: '違いはありません',
  repliesHeading: '同じ時点の同じ誘発への応手',
  replyRow: (name: string, status: string, result: string) => `${name}: ${status}・${result}`,
  remainingCards: '残ったカード',
  provenEffects: '今の盤面で発動できると確かめた効果',
  unusedEffects: '記録で使っていない効果（発動できるかは確かめていません）',
  materials: '素材',
  usages: '使用回数',
  restrictions: '制約',
  negatedEffects: '無効になっている効果',
  manualMoves: '手動処理をした手',
  manualCount: (count: number) => `${count} 手`,
  unresolved: '未解決の事項',
  faceDownExtra: 'エクストラデッキの裏側の枚数',
  drawCount: (count: number) => `${count} 枚`,
};
