import type { ReactNode } from 'react';
import { routeScreenMessages as messages } from './routeScreenMessages';
import { continuationKey } from './draftContinuation';
import type { RouteAction } from './routeWorkspace';

/** 段の下に並べるボタン。primary は「次へ」か「この内容で記録する」で、無ければ出さない。 */
export interface StepButtonsProps {
  primary?: 'next' | 'commit';
  canGoBack: boolean;
  dispatch: (action: RouteAction) => void;
  /** 進むボタンの後ろに足すボタン。 */
  children?: ReactNode;
}

/** 進む・（足したボタン）・戻る・やめるの順に並べる。 */
export function StepButtons({ primary, canGoBack, dispatch, children }: StepButtonsProps) {
  return (
    <div className="MoveForm-buttons">
      {primary && (
        <button type="button" onClick={() => dispatch({ type: primary })}>
          {primary === 'next' ? messages.next : messages.commit}
        </button>
      )}
      {children}
      {canGoBack && (
        <button type="button" onClick={() => dispatch({ type: 'back' })}>{messages.back}</button>
      )}
      <button type="button" onClick={() => dispatch({ type: 'cancel' })}>{messages.cancel}</button>
    </div>
  );
}

/** 段の下に、受け付けなかった理由を出す。空なら何も出さない。 */
export function StepProblem({ text }: { text: string }) {
  return <p className="MoveForm-problem" aria-live="polite">{text}</p>;
}

/** 止めた理由の後ろに出す、下書きが返した続け方。押すと、その続け方で入力を続ける。 */
export function StepContinuation({ options, dispatch }: {
  options: readonly { id: string; label: string }[] | undefined;
  dispatch: (action: RouteAction) => void;
}) {
  if (!options?.length) return null;
  return (
    <div className="MoveForm-buttons">
      {options.map(({ id, label }, index) => (
        <button type="button" key={id} data-focus-key={index === 0 ? continuationKey : undefined}
          onClick={() => dispatch({ type: 'continueDraft', id })}>
          {label}
        </button>
      ))}
    </div>
  );
}
