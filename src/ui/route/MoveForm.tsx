import { useId, type RefObject } from 'react';
import type { RouteSession } from '../../moves';
import { DraftStep } from './DraftStep';
import { entryMethods, type MoveEntry, type MoveForm as MoveFormState } from './moveFormState';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { StepButtons } from './StepButtons';

const entries: readonly MoveEntry[] = ['normalOrSet', 'spellTrapSet', 'extraSummon'];

/** 入力欄が受け取るもの。ref はフォーカスを移す先を探す範囲。 */
export interface MoveFormProps {
  session: RouteSession;
  form: MoveFormState;
  dispatch: (action: RouteAction) => void;
  actionsRef: RefObject<HTMLDivElement>;
  stepRef: RefObject<HTMLDivElement>;
}

function MethodStep({ form, dispatch }: {
  form: Extract<MoveFormState, { stage: 'method' }>; dispatch: (action: RouteAction) => void;
}) {
  const name = useId();
  const { entry, selection, problem } = form;
  return (
    <>
      <fieldset className="MoveForm-fieldset">
        <legend className="MoveForm-legend">
          {entry === 'spellTrapSet' ? messages.entries[entry] : messages.methodLegends[entry]}
        </legend>
        {entryMethods[entry].map(method => (
          <label className="MoveForm-option" key={method}>
            <input type="radio" name={name} value={method} checked={selection.includes(method)}
              onChange={() => dispatch({ type: 'select', ids: [method] })} />
            <span className="MoveForm-optionName">{messages.methods[method]}</span>
          </label>
        ))}
      </fieldset>
      <p className="MoveForm-problem" aria-live="polite">{problem}</p>
      <StepButtons primary="next" canGoBack={false} dispatch={dispatch} />
    </>
  );
}

/** 操作を選ぶボタンか、選んだ操作の今の段を 1 つだけ出す。 */
export function MoveForm({ session, form, dispatch, actionsRef, stepRef }: MoveFormProps) {
  if (form.stage === 'idle') {
    return (
      <div className="MoveForm-actions" ref={actionsRef}>
        {entries.map(entry => (
          <button type="button" key={entry} onClick={() => dispatch({ type: 'start', entry })}>
            {messages.entries[entry]}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="MoveForm-step" ref={stepRef}>
      {form.stage === 'method'
        ? <MethodStep form={form} dispatch={dispatch} />
        : <DraftStep session={session} form={form} dispatch={dispatch} />}
    </div>
  );
}
