import { useId, type ChangeEvent } from 'react';
import type { DraftQuestion, RouteSession } from '../../moves';
import { CandidateList } from './CandidateList';
import type { CandidateRow } from './candidateRows';
import type { DraftInputs } from './draftAnswers';
import { manualScreenMessages as messages } from './manualScreenMessages';
import { describeQuestion } from './questionLegends';
import type { QuestionOptionsProps } from './QuestionOptions';
import type { RouteAction } from './routeWorkspace';

/** 文字で答える段が受け取るもの。 */
export interface TextStepProps {
  question: DraftQuestion;
  context: QuestionOptionsProps['context'];
  inputs: DraftInputs;
  dispatch: (action: RouteAction) => void;
}

type TextField = 'playerChoice' | 'evidenceNote' | 'remainingUnknowns';

function TextArea({ field, value, hint, isRequired, dispatch }: {
  field: TextField; value: string; hint?: string; isRequired: boolean;
  dispatch: (action: RouteAction) => void;
}) {
  const id = useId();
  const hintId = useId();
  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    dispatch({ type: 'input', field, value: event.target.value });
  }
  return (
    <div className="MoveForm-field">
      <label htmlFor={id}>{messages[field]}</label>
      <textarea id={id} rows={2} value={value} aria-required={isRequired || undefined}
        aria-describedby={hint ? hintId : undefined} onChange={handleChange} />
      {hint && <p className="MoveForm-notice" id={hintId}>{hint}</p>}
    </div>
  );
}

// 出典は数が多く、選ばなくても記録できるため、開いたときだけ一覧を出す。
function listEvidenceRows(question: DraftQuestion, session: RouteSession): CandidateRow[] {
  return question.candidates.map(candidate => {
    const kind = session.catalog.evidence.find(row => row.id === candidate.id)?.kind;
    return { id: candidate.id, text: candidate.label ?? candidate.id,
      note: kind ? messages.evidenceKinds[kind] : '', reason: '', isMismatch: false };
  });
}

/** 「何をしたか」「根拠」「残った不明点（任意）」と、任意の出典を尋ねる。 */
export function ManualNotesStep({ question, context, inputs, dispatch, session, selection }:
  TextStepProps & { session: RouteSession; selection: readonly string[] }) {
  const isEvidenceSelected = selection.length > 0;
  return (
    <fieldset className="MoveForm-fieldset">
      <legend className="MoveForm-legend">{describeQuestion(question, context)}</legend>
      <TextArea field="playerChoice" value={inputs.playerChoice} isRequired dispatch={dispatch} />
      <TextArea field="evidenceNote" value={inputs.evidenceNote} isRequired dispatch={dispatch} />
      <TextArea field="remainingUnknowns" value={inputs.remainingUnknowns} isRequired={false}
        hint={messages.unknownsHint} dispatch={dispatch} />
      {question.candidates.length > 0 && (
        <details className="MoveForm-more" open={isEvidenceSelected || undefined}>
          <summary>{messages.evidence(question.candidates.length)}</summary>
          <CandidateList question={question} rows={listEvidenceRows(question, session)}
            isByZone={false} selection={selection} dispatch={dispatch} />
        </details>
      )}
    </fieldset>
  );
}

/** 払う LP のような数を、範囲を添えて入力させる。 */
export function AmountStep({ question, context, inputs, dispatch }: TextStepProps) {
  const id = useId();
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    dispatch({ type: 'input', field: 'amount', value: event.target.value });
  }
  return (
    <fieldset className="MoveForm-fieldset">
      <legend className="MoveForm-legend">{describeQuestion(question, context)}</legend>
      <div className="MoveForm-field">
        <label htmlFor={id}>{messages.amountField}</label>
        <input id={id} type="number" inputMode="numeric" min={question.minimum}
          max={question.maximum} step={1} value={inputs.amount} onChange={handleChange} />
      </div>
    </fieldset>
  );
}
