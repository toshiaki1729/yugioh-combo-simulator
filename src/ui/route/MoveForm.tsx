import { useId, type RefObject } from 'react';
import type { RouteSession } from '../../moves';
import { ChainView } from './ChainView';
import { DraftStep } from './DraftStep';
import { ManualStartStep } from './ManualStartStep';
import {
  entryMethods, type DraftContext, type MoveEntry, type MoveForm as MoveFormState,
} from './moveFormState';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { StepButtons } from './StepButtons';

const openEntries = ['normalOrSet', 'spellTrapSet', 'extraSummon', 'specialProcedure',
  'activation'] as const;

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

const manualEntry = { entry: 'manual', label: messages.entries.manual } as const;

// チェーンを組んでいる間は解決か追加の発動だけを、発動順を指定した誘発効果があればその発動だけを出す。
// 手動処理はどの時点でも選べる。
function listEntries(session: RouteSession): readonly { entry: MoveEntry; label: string }[] {
  if (session.state.chain) {
    return [{ entry: 'resolution', label: messages.entries.resolution },
      { entry: 'activation', label: messages.chainActivation }, manualEntry];
  }
  if (session.state.pendingTriggers.length) {
    return [{ entry: 'activation', label: messages.entries.activation }, manualEntry];
  }
  return [...openEntries.map(entry => ({ entry, label: messages.entries[entry] })), manualEntry];
}

function FormStep({ context, form, dispatch }: Omit<MoveFormProps, 'actionsRef' | 'stepRef'> & {
  form: Exclude<MoveFormState, { stage: 'idle' }>;
}) {
  if (form.stage === 'draft') {
    return <DraftStep context={context} form={form} dispatch={dispatch} />;
  }
  // 下書きの段は DraftStep が、直す操作か入れる位置（別の操作で分岐する時点）を問いの上に出す。
  const heading = context.edit?.staged.heading ?? context.forkHeading;
  return (
    <>
      {heading && <p className="MoveForm-context">{heading}</p>}
      {form.stage === 'method' ? <MethodStep form={form} dispatch={dispatch} />
        : <ManualStartStep session={context.session} form={form} dispatch={dispatch} />}
    </>
  );
}

// 訂正・挿入と別の操作での分岐の間は、直す操作か入れる位置（分岐する時点）をボタンの組の名前に
// し、入力をやめるボタンを添える。
function EntryButtons({ context, dispatch, actionsRef }: Pick<MoveFormProps,
  'context' | 'dispatch' | 'actionsRef'>) {
  const headingId = useId();
  const heading = context.edit?.staged.heading ?? context.forkHeading;
  return (
    <>
      {heading && <p className="MoveForm-context" id={headingId}>{heading}</p>}
      <div className="MoveForm-actions" ref={actionsRef} role={heading ? 'group' : undefined}
        aria-labelledby={heading ? headingId : undefined}>
        {listEntries(context.session).map(({ entry, label }) => (
          <button type="button" key={entry} onClick={() => dispatch({ type: 'start', entry })}>
            {label}
          </button>
        ))}
        {heading && (
          <button type="button" onClick={() => dispatch({ type: 'cancel' })}>
            {messages.cancel}
          </button>
        )}
      </div>
    </>
  );
}

/** 操作を選ぶボタンか、選んだ操作の今の段を 1 つだけ出す。チェーンはどちらの間も出す。 */
export function MoveForm({ context, form, dispatch, actionsRef, stepRef }: MoveFormProps) {
  return (
    <>
      <ChainView session={context.session} />
      {form.stage === 'idle' ? (
        <EntryButtons context={context} dispatch={dispatch} actionsRef={actionsRef} />
      ) : (
        <div className="MoveForm-step" ref={stepRef}>
          <FormStep context={context} form={form} dispatch={dispatch} />
        </div>
      )}
    </>
  );
}
