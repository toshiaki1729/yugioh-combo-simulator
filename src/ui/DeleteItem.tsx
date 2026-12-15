import { useLayoutEffect, useRef } from 'react';
import { editorMessages as words } from './editorMessages';
import { branchScreenMessages as buttons } from './route/branchScreenMessages';

/** 削除前に「やめる」にフォーカスを移す。 */
export function DeleteItem({ label, remove, confirm, ask, disabled }: {
  label: string; remove: () => void; confirm: boolean; ask: (value: boolean) => void;
  disabled?: boolean;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (confirm) cancel.current?.focus(); }, [confirm]);
  function dismiss() {
    ask(false);
    trigger.current?.focus();
  }
  return (
    <div>
      <button ref={trigger} disabled={disabled} type="button" onClick={() => ask(true)}>
        {label}
      </button>
      {confirm && (
        <div role="group" aria-label={label}>
          <p>{words.confirm}</p>
          <button ref={cancel} type="button" disabled={disabled} onClick={dismiss}>
            {buttons.cancel}
          </button>
          <button type="button" disabled={disabled} onClick={remove}>
            {buttons.confirmRemove}
          </button>
        </div>
      )}
    </div>
  );
}
