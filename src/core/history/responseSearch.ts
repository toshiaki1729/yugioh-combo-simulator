/** 応答一回分の試算で試せる発動の組と、具体的な処理候補の数を制限する。 */
export const RESPONSE_SEARCH_LIMIT = 256;

/** 上限のため次の候補を試せなかった場合だけ、照会結果を保留する。 */
export interface ResponseSearch {
  remaining: number;
  exhausted: boolean;
}

/** 選択を確定する通常の操作では上限を設けない。 */
export function takeSearchStep(search?: ResponseSearch) {
  if (!search) return true;
  if (search.remaining > 0) {
    search.remaining--;
    return true;
  }
  search.exhausted = true;
  return false;
}

