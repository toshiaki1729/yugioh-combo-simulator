import type { OperationFailure } from '../operations/operationMessages';

/** 応答の可否と、確認できなかった条件をカード名とともに示す。 */
export const responseMessages = {
  'clause-not-selected': 'この処理は選びませんでした。',
  'battle-step-unknown': 'バトルフェイズのどのステップか分かりません。',
  'responded-resolution-unknown': '直前の効果の定義または発動時の選択から、解決時の処理を確認できません。',
  'trap-subtype-unknown': '直前に発動したカードがカウンター罠かどうか分かりません。',
  'response-available': (card: string) => `${card}はこの時点で発動できます。`,
  'response-detail': (card: string, reason: string) => `${card}の発動について、${reason}`,
  'activation-cost-unverified': '発動時の選択またはコストを確認できません。',
  'hand-permission-unverified': '場のカードの効果でこの速攻魔法を手札から発動できるか分かりません。',
  'activation-target-missing': '発動時に選べるカードの枚数が足りません。',
  'activation-target-unknown': '発動時に必要な枚数のカードを選べるか分かりません。',
  'activation-slot-missing': '発動するカードを置くゾーンが空いていません。',
};

type QueryCode = 'activation-cost-unverified' | 'activation-target-missing'
  | 'activation-target-unknown' | 'activation-slot-missing';

/** 応答の試算で不足した情報と、確かめた不成立を区別する。 */
export function failResponse(code: QueryCode, detail?: string): OperationFailure {
  const unknown = code === 'activation-cost-unverified' || code === 'activation-target-unknown';
  return { ok: false, status: unknown ? '情報不足' : '条件を満たさない',
    diagnostic: { code, path: ['clauses'], detail, reason: responseMessages[code] } };
}
