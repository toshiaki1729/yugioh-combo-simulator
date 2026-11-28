import { useId, type ChangeEvent } from 'react';
import type { RouteSession } from '../../moves';
import { listManualKinds } from './manualFormState';
import { manualScreenMessages as messages } from './manualScreenMessages';
import type { MoveForm } from './moveFormState';
import type { RouteAction } from './routeWorkspace';
import { StepButtons, StepProblem } from './StepButtons';

/** 手動処理を始める段が受け取るもの。 */
export interface ManualStartStepProps {
  session: RouteSession;
  form: Extract<MoveForm, { stage: 'manualStart' }>;
  dispatch: (action: RouteAction) => void;
}

/** 発動としてチェーンに積むか、チェーンを作らない手順にするかと、効果の名前を決める。 */
export function ManualStartStep({ session, form, dispatch }: ManualStartStepProps) {
  const name = useId();
  const labelId = useId();
  const hintId = useId();
  function handleLabel(event: ChangeEvent<HTMLInputElement>) {
    dispatch({ type: 'input', field: 'label', value: event.target.value });
  }
  return (
    <>
      <fieldset className="MoveForm-fieldset">
        <legend className="MoveForm-legend">{messages.startLegend}</legend>
        <p className="MoveForm-notice">{messages.startNotice}</p>
        {listManualKinds(session).map(kind => (
          <label className="MoveForm-option" key={kind}>
            <input type="radio" name={name} value={kind} checked={form.selection.includes(kind)}
              onChange={() => dispatch({ type: 'select', ids: [kind] })} />
            <span className="MoveForm-optionName">{messages.kinds[kind]}</span>
          </label>
        ))}
      </fieldset>
      <div className="MoveForm-field">
        <label htmlFor={labelId}>{messages.labelField}</label>
        <input id={labelId} type="text" value={form.label} aria-describedby={hintId}
          onChange={handleLabel} />
        <p className="MoveForm-notice" id={hintId}>{messages.labelHint}</p>
      </div>
      <StepProblem text={form.problem} />
      <StepButtons primary="next" canGoBack={false} dispatch={dispatch} />
    </>
  );
}
