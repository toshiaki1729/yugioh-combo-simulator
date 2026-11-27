import { useLayoutEffect, useRef } from 'react';

/** 外した行の位置と、行が残らなかったときに戻る見出し。 */
export interface RemovalFocusRequest {
  listId: string;
  rowIndex: number;
  headingId: string;
}

/** 「外す」ボタンに付け、行を外した後の移動先として探す。 */
export const REMOVE_BUTTON_ATTRIBUTE = 'data-remove-button';

// 行を外すと押したボタンも消えるため、描き直した後に次の行・前の行・見出しの順で移す。
function moveFocus({ listId, rowIndex, headingId }: RemovalFocusRequest) {
  const rows = document.getElementById(listId)?.children;
  const row = rows?.item(rowIndex) ?? rows?.item(rowIndex - 1);
  const button = row?.querySelector<HTMLElement>(`[${REMOVE_BUTTON_ATTRIBUTE}]`);
  (button ?? document.getElementById(headingId))?.focus();
}

/** 行を外す直前に呼ぶ関数を返す。フォーカスはページの先頭に戻さない。 */
export function useRemovalFocus(): (request: RemovalFocusRequest) => void {
  const pending = useRef<RemovalFocusRequest>();
  useLayoutEffect(() => {
    if (!pending.current) return;
    moveFocus(pending.current);
    pending.current = undefined;
  });
  return request => {
    pending.current = request;
  };
}
