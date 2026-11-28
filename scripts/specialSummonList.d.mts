/** 公式一覧の保存先。 */
export const specialSummonPath: string;

type ListFailure = { ok: false; code: string; reason: string };

/** 公式の検索結果を全ページ照合して保存する。 */
export function fetchSpecialSummonList(target: string, fetchPage?: typeof fetch): Promise<
  { ok: true; total: number; pages: number } | ListFailure
>;

/** 保存済みの一覧の出典、件数と CID の並びを確認する。 */
export function decodeSpecialSummonList(value: unknown):
  { ok: true; value: { checkedAt: string; cids: readonly number[] } } | ListFailure;
