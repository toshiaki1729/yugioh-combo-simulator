import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { warningScreenMessages as messages } from './warningScreenMessages';

/** 環境の名前の入力欄が受け取るもの。onApply は受け付けなかった理由を返す（受け付けたら空）。 */
export interface EnvironmentNameFormProps {
  name: string;
  submitLabel: string;
  onApply: (name: string) => Promise<string>;
  onCancel: () => void;
}

/** 環境を作る・名前を変えるときの入力欄。開いたときに入力欄へフォーカスを移す。 */
export function EnvironmentNameForm({ name, submitLabel, onApply, onCancel }:
  EnvironmentNameFormProps) {
  const fieldId = useId();
  const problemId = useId();
  const [text, setText] = useState(name);
  const [problem, setProblem] = useState('');
  const fieldRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    fieldRef.current?.focus();
    fieldRef.current?.select();
  }, []);
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    setText(event.target.value);
    setProblem('');
  }
  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const reason = await onApply(text);
    if (reason) {
      setProblem(reason);
      fieldRef.current?.focus();
    }
  }
  return (
    <form className="DeckWarnings-form" onSubmit={handleSubmit}>
      <label className="DeckSettings-label" htmlFor={fieldId}>{messages.environmentName}</label>
      <input id={fieldId} ref={fieldRef} type="text" value={text} onChange={handleChange}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? problemId : undefined} />
      <p className="DeckWarnings-problem" id={problemId} aria-live="polite">{problem}</p>
      <div className="DeckWarnings-buttons">
        <button type="submit">{submitLabel}</button>
        <button type="button" onClick={onCancel}>{messages.cancel}</button>
      </div>
    </form>
  );
}

/** 環境の削除の確認が受け取るもの。 */
export interface EnvironmentDeleteConfirmProps {
  name: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 環境を削除する前に確かめる。消す操作の確認なので「やめる」を先に置き、開いたときにそこへ
 * フォーカスを移す。
 */
export function EnvironmentDeleteConfirm({ name, onConfirm, onCancel }:
  EnvironmentDeleteConfirmProps) {
  const textId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div className="DeckWarnings-form" role="group" aria-labelledby={textId}>
      <p id={textId}>{messages.deleteWarning(name)}</p>
      <div className="DeckWarnings-buttons">
        <button type="button" ref={cancelRef} onClick={onCancel}>{messages.cancel}</button>
        <button type="button" onClick={onConfirm}>{messages.confirmDelete}</button>
      </div>
    </div>
  );
}
