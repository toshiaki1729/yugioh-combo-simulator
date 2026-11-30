import { useId, useLayoutEffect, useMemo, useRef } from 'react';
import type { CardSearchPanelProps } from '../cards/CardSearch';
import type { BookWorkspace } from './bookWorkspace';
import { editResultKey } from './actionEditWorkspace';
import { readHeadOutcome } from '../goals/goalRows';
import { BranchNotes } from './BranchNotes';
import { BranchTree } from './BranchTree';
import { ChainView } from './ChainView';
import { historyKeys } from './editActions';
import { EditResultView } from './EditBranchLists';
import { editScreenMessages as editWords } from './editScreenMessages';
import { getBranchName } from './branchRows';
import { findFirstControl } from './focusTargets';
import { HistoricalBranchView } from './HistoricalBranchView';
import { MoveForm } from './MoveForm';
import { MoveList } from './MoveList';
import { BranchReviewNotice } from './RepairSuffix';
import { RevisionHistory } from './RevisionHistory';
import { RouteBoard } from './RouteBoard';
import { RouteLanding } from './RouteLanding';
import { routeScreenMessages as messages } from './routeScreenMessages';
import { getDraftSession, type RouteAction, type RouteWorkspace } from './routeWorkspace';
import './RouteSection.css';

/** 展開の入力が受け取るもの。dispatch は DeckWorkspace の状態を一度だけ更新する。 */
export interface RouteSectionProps {
  route: RouteWorkspace;
  dispatch: (action: RouteAction) => void;
}

// 記録・取り消し・枝の操作の後に、次に操作する場所へフォーカスを移す。DOM との同期だけを行う。
function useRouteFocus({ focus, serial, focusKey }: RouteWorkspace) {
  const sectionRef = useRef<HTMLElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<HTMLDivElement>(null);
  const movesRef = useRef<HTMLHeadingElement>(null);
  const landingRef = useRef<HTMLHeadingElement>(null);
  const branchRef = useRef<HTMLHeadingElement>(null);
  const treeRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!focus || serial === 0) return;
    if (focus === 'element') {
      const selector = `[data-focus-key="${focusKey ?? ''}"]`;
      sectionRef.current?.querySelector<HTMLElement>(selector)?.focus();
      return;
    }
    const areas = { actions: actionsRef, step: stepRef, moves: movesRef, landing: landingRef,
      branch: branchRef, tree: treeRef };
    const area = areas[focus].current;
    const control = focus === 'actions' || focus === 'step' ? findFirstControl(area) : area;
    control?.focus();
  }, [focus, serial, focusKey]);
  return { sectionRef, actionsRef, stepRef, movesRef, landingRef, branchRef, treeRef };
}

type Refs = ReturnType<typeof useRouteFocus>;

// 相手の発動のカードを名前で探す欄は、読み込み済みのカードデータを使う。
function useCardSearch(book: BookWorkspace | undefined): CardSearchPanelProps | undefined {
  return useMemo(() => book && {
    load: { status: 'ready', cardDb: book.sources.cardDb },
    authored: { ok: true, value: book.sources.authored },
  }, [book?.sources]);
}

// 開いている枝の今の版の状態（着地点・目標の結果・停止・印）。枝の正本が無ければ undefined。
function useOpenOutcome(book: BookWorkspace | undefined) {
  const routeBook = book?.editor.book;
  const openId = book?.editor.ref.id;
  return useMemo(() => (routeBook && openId ? readHeadOutcome(routeBook, openId) : undefined),
    [routeBook, openId]);
}

// 開いている枝の盤面・入力欄・手順・着地点・メモ。分岐と訂正の下書きの間は、盤面と入力欄がその
// 時点を示す。分岐点までの手に確かめ直しが必要な枝と止めた枝は、新しい操作を受け付けないため、
// 入力欄を出さない。分岐と訂正の下書きは別の盤面で入力するため、その間は入力欄を出す。
function OpenBranch({ route, dispatch, refs }: RouteSectionProps & { refs: Refs }) {
  const { book } = route;
  const cardSearch = useCardSearch(book);
  const outcome = useOpenOutcome(book);
  const session = route.session!;
  const draftSession = getDraftSession(route) ?? session;
  const edit = book?.edit && { staged: book.edit, openId: book.editor.ref.id };
  const context = { session: draftSession, searchCards: route.searchCards, cardSearch,
    forkHeading: book?.fork?.heading, edit };
  const isBlocked = book?.editor.repair?.forkProblem !== undefined
    || outcome?.status === 'stopped';
  const isLocked = isBlocked && !edit && !book?.fork;
  return (
    <>
      <RouteBoard session={draftSession} />
      {isLocked ? <ChainView session={session} /> : (
        <MoveForm context={context} form={route.form} dispatch={dispatch}
          actionsRef={refs.actionsRef} stepRef={refs.stepRef} />
      )}
      <MoveList session={session} dispatch={dispatch} headingRef={refs.movesRef}
        book={route.book} />
      <RouteLanding session={session} problem={route.landingProblem} dispatch={dispatch}
        headingRef={refs.landingRef} evaluation={outcome?.evaluation} />
      {outcome && <BranchNotes outcome={outcome} problem={book?.noteProblem}
        draft={route.noteDrafts?.[outcome.ref.id]}
        dispatch={dispatch} />}
    </>
  );
}

function RouteBody({ route, dispatch, refs }: RouteSectionProps & { refs: Refs }) {
  const { book } = route;
  if (!book) return <OpenBranch route={route} dispatch={dispatch} refs={refs} />;
  const shownId = book.view?.id ?? book.editor.ref.id;
  return (
    <>
      <BranchTree book={book} dispatch={dispatch} headingRef={refs.treeRef} />
      <h3 className="RouteSection-subheading RouteSection-branch" ref={refs.branchRef}
        tabIndex={-1}>
        {getBranchName(book.editor.book, shownId)}
      </h3>
      {book.history ? (
        <RevisionHistory book={book} history={book.history} dispatch={dispatch} />
      ) : (
        <>
          <BranchTools book={book} dispatch={dispatch} />
          {book.view ? <HistoricalBranchView view={book.view} />
            : <OpenBranch route={route} dispatch={dispatch} refs={refs} />}
        </>
      )}
    </>
  );
}

// 開いている枝の「前の版を見る」と、確かめ直しが必要な理由、直前の訂正の結果。
function BranchTools({ book, dispatch }: { book: BookWorkspace;
  dispatch: (action: RouteAction) => void }) {
  return (
    <>
      <div className="MoveForm-buttons">
        <button type="button" data-focus-key={historyKeys.toggle}
          onClick={() => dispatch({ type: 'showHistory' })}>
          {editWords.history}
        </button>
      </div>
      {!book.view && <BranchReviewNotice book={book} />}
      {book.editResult && <EditResultView names={book.editResult} focusKey={editResultKey} />}
    </>
  );
}

/** 作った初手から、盤面を見ながら一手ずつ入力し、枝を作り、取り消し、着地点を記録する。 */
export function RouteSection({ route, dispatch }: RouteSectionProps) {
  const headingId = useId();
  const refs = useRouteFocus(route);
  return (
    <section className="RouteSection" aria-labelledby={headingId} ref={refs.sectionRef}>
      <h2 id={headingId}>{messages.heading}</h2>
      {/* 同じ文でも、操作のたびに要素を入れ替えて読み上げさせる。 */}
      <p className="RouteSection-notice" role="status">
        {route.notice && <span key={route.serial}>{route.notice}</span>}
      </p>
      {!route.session ? <p className="MoveForm-problem">{route.startProblem}</p>
        : <RouteBody route={route} dispatch={dispatch} refs={refs} />}
    </section>
  );
}
