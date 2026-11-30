import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { branchScreenMessages as words } from './branchScreenMessages';

/** 名前の入力欄が受け取るもの。name は今の名前で、入力欄の最初の値にする。 */
export interface BranchNameFormProps {
  name: string;
  onApply: (name: string) => void;
  onCancel: () => void;
}

/** 枝の名前を書き換える。開いたときに入力欄へフォーカスを移す。 */
export function BranchNameForm({ name, onApply, onCancel }: BranchNameFormProps) {
  const fieldId = useId();
  const hintId = useId();
  const [text, setText] = useState(name);
  const fieldRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    fieldRef.current?.focus();
    fieldRef.current?.select();
  }, []);
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    setText(event.target.value);
  }
  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onApply(text);
  }
  return (
    <form className="BranchTree-form" onSubmit={handleSubmit}>
      <label htmlFor={fieldId}>{words.nameField}</label>
      <input id={fieldId} ref={fieldRef} type="text" value={text} aria-describedby={hintId}
        onChange={handleChange} />
      <p className="BranchTree-hint" id={hintId}>{words.nameHint}</p>
      <div className="BranchTree-buttons">
        <button type="submit">{words.applyName}</button>
        <button type="button" onClick={onCancel}>{words.cancel}</button>
      </div>
    </form>
  );
}

/** 削除の確認が受け取るもの。forks は一緒に消える枝の数。 */
export interface BranchRemoveConfirmProps {
  forks: number;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 枝を削除する前に、元に戻せないことと、一緒に消える枝の数を伝えて確かめる。消す操作の確認なので
 * 「やめる」を先に置き、開いたときにそこへフォーカスを移す。
 */
export function BranchRemoveConfirm({ forks, onConfirm, onCancel }: BranchRemoveConfirmProps) {
  const textId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div className="BranchTree-confirm" role="group" aria-labelledby={textId}>
      <p id={textId}>{words.removeWarning(forks)}</p>
      <div className="BranchTree-buttons">
        <button type="button" ref={cancelRef} onClick={onCancel}>{words.cancel}</button>
        <button type="button" onClick={onConfirm}>{words.confirmRemove}</button>
      </div>
    </div>
  );
}
