import { useId, useLayoutEffect, useRef } from 'react';
import type { RemakeMethod } from './openingWorkspace';
import { openingScreenMessages as messages } from './openingScreenMessages';
import type { OpeningActions } from './useOpeningActions';

/** 確認が受け取るもの。method は確認を待っている作り方。 */
export interface RemakeConfirmProps {
  method: RemakeMethod;
  actions: OpeningActions;
}

// 出したときに「作り直す」へ移し、閉じたら押したボタンへ戻す。
function useReturnFocus() {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const returnRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    returnRef.current = document.activeElement;
    confirmRef.current?.focus();
  }, []);
  function restoreFocus() {
    const target = returnRef.current;
    if (target instanceof HTMLElement && target.isConnected) target.focus();
  }
  return { confirmRef, restoreFocus };
}

/** 手順を入力した後に初手を作り直す前に、手順が消えることを伝えて確かめる。 */
export function RemakeConfirm({ method, actions }: RemakeConfirmProps) {
  const textId = useId();
  const { confirmRef, restoreFocus } = useReturnFocus();
  function handleConfirm() {
    // 作り直せたときは、新しい初手の見出しへ移る。失敗したときは押したボタンに残る。
    restoreFocus();
    actions.confirmRemake(method);
  }
  function handleCancel() {
    restoreFocus();
    actions.cancelRemake();
  }
  return (
    <div className="RemakeConfirm" role="group" aria-labelledby={textId}>
      <p id={textId}>{messages.remakeWarning}</p>
      <div className="OpeningSection-actions">
        <button type="button" ref={confirmRef} onClick={handleConfirm}>{messages.remake}</button>
        <button type="button" onClick={handleCancel}>{messages.cancelRemake}</button>
      </div>
    </div>
  );
}
