import {
  useId, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent,
} from 'react';
import type { BranchId } from '../../core';
import { noteKeys } from '../goals/goalActions';
import type { BookOutcome } from '../goals/goalRows';
import { goalScreenMessages as words } from '../goals/goalScreenMessages';
import type { RouteAction } from './routeWorkspace';

/**
 * 開いている枝のメモが受け取るもの。outcome はその枝の今の版の状態、problem は断られた理由、
 * draft はまだ記録していない妨害の内訳（ほかの枝を開いても、展開の入力の状態に残る）。
 */
export interface BranchNotesProps {
  outcome: BookOutcome;
  problem: string | undefined;
  draft?: string;
  dispatch: (action: RouteAction) => void;
}

type Dispatch = BranchNotesProps['dispatch'];

// 書いたとおりに記録する（前後の空白や改行も消さない）。上限の文字数は欄の説明に出す。書きかけの
// 内訳は、記録するまで展開の入力の状態に枝ごとに残し、記録していないことを欄の説明に添える。
function BreakdownForm({ id, saved, draft, dispatch }: { id: BranchId; saved: string;
  draft: string | undefined; dispatch: Dispatch }) {
  const fieldId = useId();
  const hintId = useId();
  const text = draft ?? saved;
  const isUnsaved = draft !== undefined && draft !== saved;
  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    dispatch({ type: 'draftBreakdown', id, text: event.target.value });
  }
  function handleSave() {
    dispatch({ type: 'annotate', id, annotation: { kind: 'breakdown', text } });
  }
  return (
    <div className="MoveForm-field GoalNotes-breakdown">
      <label htmlFor={fieldId}>{words.breakdown}</label>
      <textarea id={fieldId} value={text} rows={3} aria-describedby={hintId}
        onChange={handleChange} />
      <p className="MoveForm-note" id={hintId}>
        {words.breakdownHint([...text].length)}
        {isUnsaved && ` ${words.breakdownUnsaved}`}
      </p>
      <div className="MoveForm-buttons">
        <button type="button" data-focus-key={noteKeys.breakdown} onClick={handleSave}>
          {words.saveBreakdown}
        </button>
      </div>
    </div>
  );
}

// 「この枝をここで止める」で理由の欄を開き、開いたら欄へ、やめたら押したボタンへフォーカスを移す。
function StopForm({ id, dispatch }: { id: BranchId; dispatch: Dispatch }) {
  const fieldId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (isOpen) fieldRef.current?.focus();
  }, [isOpen]);
  function handleCancel() {
    setIsOpen(false);
    buttonRef.current?.focus();
  }
  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    // 理由を書かなかったときは、空の理由を記録しない。
    const annotation = reason.trim() ? { kind: 'stop' as const, reason }
      : { kind: 'stop' as const };
    dispatch({ type: 'annotate', id, annotation });
  }
  if (!isOpen) {
    return (
      <div className="MoveForm-buttons">
        <button type="button" ref={buttonRef} data-focus-key={noteKeys.stop}
          onClick={() => setIsOpen(true)}>{words.stop}</button>
      </div>
    );
  }
  return (
    <form className="MoveForm-field GoalNotes-stop" onSubmit={handleSubmit}>
      <label htmlFor={fieldId}>{words.stopReason}</label>
      <input id={fieldId} ref={fieldRef} type="text" value={reason}
        onChange={event => setReason(event.target.value)} />
      <div className="MoveForm-buttons">
        <button type="submit">{words.confirmStop}</button>
        <button type="button" onClick={handleCancel}>{words.cancel}</button>
      </div>
    </form>
  );
}

function StoppedNotice({ outcome, dispatch }: { outcome: BookOutcome; dispatch: Dispatch }) {
  const reason = outcome.stop ? outcome.stop.reason : undefined;
  return (
    <div className="GoalNotes-stopped">
      <p className="GoalNotes-stopLabel">{words.stopped}</p>
      {reason && <p className="GoalNotes-text">{words.stopReasonText(reason)}</p>}
      <div className="MoveForm-buttons">
        <button type="button" data-focus-key={noteKeys.resume}
          onClick={() => dispatch({ type: 'annotate', id: outcome.ref.id,
            annotation: { kind: 'resume' } })}>
          {words.resume}
        </button>
      </div>
    </div>
  );
}

function MarkToggle({ outcome, dispatch }: { outcome: BookOutcome; dispatch: Dispatch }) {
  const isMarked = outcome.reply?.marked === true;
  function handleToggle() {
    dispatch({ type: 'annotate', id: outcome.ref.id,
      annotation: { kind: 'mark', marked: !isMarked } });
  }
  return (
    <div className="MoveForm-buttons GoalNotes-mark">
      {isMarked && <span className="GoalNotes-marked">{words.marked}</span>}
      <button type="button" data-focus-key={noteKeys.mark} onClick={handleToggle}>
        {isMarked ? words.unmark : words.mark}
      </button>
    </div>
  );
}

/**
 * 開いている枝の妨害の内訳（着地点を記録した枝だけ）、この枝をここで止める・停止の解除、相手の
 * 誘発で分かれた枝の「マスカン候補」の印。どれも開いている枝の新しい版として記録する。
 */
export function BranchNotes({ outcome, problem, draft, dispatch }: BranchNotesProps) {
  const headingId = useId();
  const { id } = outcome.ref;
  const saved = outcome.breakdown ?? '';
  return (
    <div className="GoalNotes" role="group" aria-labelledby={headingId}>
      <h3 className="RouteSection-subheading" id={headingId}>{words.notesHeading}</h3>
      {outcome.status === 'landed' && (
        <BreakdownForm id={id} saved={saved} draft={draft} dispatch={dispatch} />
      )}
      {outcome.status === 'editing' && (
        <p className="MoveForm-note">{words.breakdownNeedsLanding}</p>
      )}
      {outcome.status === 'stopped' ? <StoppedNotice outcome={outcome} dispatch={dispatch} />
        : <StopForm key={id} id={id} dispatch={dispatch} />}
      {outcome.reply && <MarkToggle outcome={outcome} dispatch={dispatch} />}
      <p className="MoveForm-problem" aria-live="polite">{problem}</p>
    </div>
  );
}
