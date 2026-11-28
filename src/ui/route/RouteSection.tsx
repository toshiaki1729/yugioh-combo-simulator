import { useId, useLayoutEffect, useRef } from 'react';
import { MoveForm } from './MoveForm';
import { MoveList } from './MoveList';
import { RouteBoard } from './RouteBoard';
import { RouteLanding } from './RouteLanding';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction, RouteWorkspace } from './routeWorkspace';
import './RouteSection.css';

/** 展開の入力が受け取るもの。dispatch は DeckWorkspace の状態を一度だけ更新する。 */
export interface RouteSectionProps {
  route: RouteWorkspace;
  dispatch: (action: RouteAction) => void;
}

// 選んであるラジオボタンがあればそこへ、無ければ最初の操作（入力欄を含む）へ移す。
function findFirstControl(area: HTMLElement | null) {
  return area?.querySelector<HTMLElement>('input[type="radio"]:checked')
    ?? area?.querySelector<HTMLElement>('input, textarea, button');
}

// 記録・取り消しの後に、次に操作する場所へフォーカスを移す。DOM との同期だけを行う。
function useRouteFocus({ focus, serial }: RouteWorkspace) {
  const actionsRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<HTMLDivElement>(null);
  const movesRef = useRef<HTMLHeadingElement>(null);
  const landingRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!focus || serial === 0) return;
    const areas = { actions: actionsRef, step: stepRef, moves: movesRef, landing: landingRef };
    const area = areas[focus].current;
    const control = focus === 'actions' || focus === 'step' ? findFirstControl(area) : area;
    control?.focus();
  }, [focus, serial]);
  return { actionsRef, stepRef, movesRef, landingRef };
}

/** 作った初手から、盤面を見ながら一手ずつ入力し、取り消し、着地点を記録する。 */
export function RouteSection({ route, dispatch }: RouteSectionProps) {
  const headingId = useId();
  const refs = useRouteFocus(route);
  const { session } = route;
  return (
    <section className="RouteSection" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.heading}</h2>
      {/* 同じ文でも、操作のたびに要素を入れ替えて読み上げさせる。 */}
      <p className="RouteSection-notice" role="status">
        {route.notice && <span key={route.serial}>{route.notice}</span>}
      </p>
      {!session ? <p className="MoveForm-problem">{route.startProblem}</p> : (
        <>
          <RouteBoard session={session} />
          <MoveForm context={{ session, searchCards: route.searchCards }} form={route.form}
            dispatch={dispatch} actionsRef={refs.actionsRef} stepRef={refs.stepRef} />
          <MoveList session={session} dispatch={dispatch} headingRef={refs.movesRef} />
          <RouteLanding session={session} problem={route.landingProblem} dispatch={dispatch}
            headingRef={refs.landingRef} />
        </>
      )}
    </section>
  );
}
