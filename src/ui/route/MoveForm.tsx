import { useId, type RefObject } from 'react';
import type { RouteSession } from '../../moves';
import { ChainView } from './ChainView';
import { DraftStep } from './DraftStep';
import {
  entryMethods, type DraftContext, type MoveEntry, type MoveForm as MoveFormState,
} from './moveFormState';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { StepButtons } from './StepButtons';

const openEntries: readonly MoveEntry[] = ['normalOrSet', 'spellTrapSet', 'extraSummon',
  'activation'];

/** 入力欄が受け取るもの。ref はフォーカスを移す先を探す範囲。 */
export interface MoveFormProps {
  context: DraftContext;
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

// チェーンを組んでいる間は解決か追加の発動だけを、発動順を指定した誘発効果があればその発動だけを出す。
function listEntries(session: RouteSession) {
  if (session.state.chain) {
    return [{ entry: 'resolution', label: messages.entries.resolution },
      { entry: 'activation', label: messages.chainActivation }] as const;
  }
  if (session.state.pendingTriggers.length) {
    return [{ entry: 'activation', label: messages.entries.activation }] as const;
  }
  return openEntries.map(entry => ({ entry, label: messages.entries[entry] }));
}

/** 操作を選ぶボタンか、選んだ操作の今の段を 1 つだけ出す。チェーンはどちらの間も出す。 */
export function MoveForm({ context, form, dispatch, actionsRef, stepRef }: MoveFormProps) {
  return (
    <>
      <ChainView session={context.session} />
      {form.stage === 'idle' ? (
        <div className="MoveForm-actions" ref={actionsRef}>
          {listEntries(context.session).map(({ entry, label }) => (
            <button type="button" key={entry} onClick={() => dispatch({ type: 'start', entry })}>
              {label}
            </button>
          ))}
        </div>
      ) : (
        <div className="MoveForm-step" ref={stepRef}>
          {form.stage === 'method'
            ? <MethodStep form={form} dispatch={dispatch} />
            : <DraftStep context={context} form={form} dispatch={dispatch} />}
        </div>
      )}
    </>
  );
}
