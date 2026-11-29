/** 応答の可否と、確認できなかった条件をカード名とともに示す。 */
export const responseMessages = {
  'clause-not-selected': 'この処理は選びませんでした。',
  'battle-step-unknown': 'バトルフェイズのどのステップか分かりません。',
  'response-available': (card: string) => `${card}はこの時点で発動できます。`,
  'response-detail': (card: string, reason: string) => `${card}の発動について、${reason}`,
  'activation-cost-unverified': '発動時の選択またはコストを確認できません。',
  'hand-permission-unverified': '場のカードの効果でこの速攻魔法を手札から発動できるか分かりません。',
  'activation-target-missing': '発動時に選べるカードの枚数が足りません。',
  'activation-target-unknown': '発動時に必要な枚数のカードを選べるか分かりません。',
  'activation-slot-missing': '発動するカードを置くゾーンが空いていません。',
};
