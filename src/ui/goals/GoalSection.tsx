import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { BranchId } from '../../core';
import { BASELINE_BRANCH_ID } from '../../moves';
import type { BookWorkspace } from '../route/bookWorkspace';
import { listBranchNames } from '../route/branchRows';
import type { RouteAction, RouteWorkspace } from '../route/routeWorkspace';
import { comparisonScreenMessages as compareWords } from './comparisonScreenMessages';
import { ComparisonView } from './ComparisonView';
import { GoalEditor } from './GoalEditor';
import { goalScreenMessages as words } from './goalScreenMessages';
import './GoalSection.css';

/** 目標と比較の欄が受け取るもの。dispatch は展開の入力と同じ状態を一度だけ更新する。 */
export interface GoalSectionProps {
  route: RouteWorkspace;
  dispatch: (action: RouteAction) => void;
}

// 比較を開いたら見出しへ、閉じたら開いたボタンへフォーカスを移す。DOM との同期だけを行う。
function useComparisonFocus(shown: BranchId | undefined) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const closed = useRef<BranchId>();
  useLayoutEffect(() => {
    if (shown) {
      headingRef.current?.focus();
      return;
    }
    const id = closed.current;
    closed.current = undefined;
    if (id) listRef.current?.querySelector<HTMLElement>(`[data-compare="${id}"]`)?.focus();
  }, [shown]);
  return { headingRef, listRef, markClosed: (id: BranchId) => { closed.current = id; } };
}

interface CompareListProps {
  ids: readonly BranchId[];
  names: ReadonlyMap<BranchId, string>;
  listRef: RefObject<HTMLUListElement>;
  onOpen: (id: BranchId) => void;
}

// 無誘発ルートのほかの今の枝を並べ、枝ごとに「無誘発ルートと比べる」を置く。
function CompareList({ ids, names, listRef, onOpen }: CompareListProps) {
  if (ids.length === 0) return <p className="MoveList-empty">{compareWords.noBranches}</p>;
  return (
    <ul className="GoalSection-branches" ref={listRef}>
      {ids.map(id => (
        <li className="GoalSection-branch" key={id}>
          <span>{names.get(id)}</span>
          <button type="button" data-compare={id}
            aria-label={compareWords.compareLabel(names.get(id) ?? '')}
            onClick={() => onOpen(id)}>
            {compareWords.compare}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ComparisonArea({ book }: { book: BookWorkspace }) {
  const [compared, setCompared] = useState<BranchId>();
  const routeBook = book.editor.book;
  const names = useMemo(() => listBranchNames(routeBook), [routeBook]);
  const ids = [...names.keys()].filter(id => id !== BASELINE_BRANCH_ID);
  const shown = compared && routeBook.heads[compared] ? compared : undefined;
  const { headingRef, listRef, markClosed } = useComparisonFocus(shown);
  function handleClose() {
    if (shown) markClosed(shown);
    setCompared(undefined);
  }
  return (
    <div className="GoalSection-comparison">
      <h3 className="RouteSection-subheading">{compareWords.heading}</h3>
      {shown ? (
        <ComparisonView book={book} id={shown} names={names} headingRef={headingRef}
          onClose={handleClose} />
      ) : <CompareList ids={ids} names={names} listRef={listRef} onOpen={setCompared} />}
    </div>
  );
}

/**
 * ルートの目標（段階・条件・候補）の編集と、枝ごとの無誘発ルートとの比較。目標の結果と比較の違いは
 * src/moves のモデルが求め、ここでは並べるだけにする。
 */
export function GoalSection({ route, dispatch }: GoalSectionProps) {
  const headingId = useId();
  const { book } = route;
  if (!book) return null;
  const notice = book.goalNotice;
  return (
    <section className="GoalSection" aria-labelledby={headingId}>
      <h2 id={headingId}>{words.heading}</h2>
      {/* 同じ文でも、操作のたびに要素を入れ替えて読み上げさせる。 */}
      <p className="RouteSection-notice" role="status">
        {notice && <span key={notice.serial}>{notice.text}</span>}
      </p>
      <GoalEditor book={book} dispatch={dispatch} />
      <ComparisonArea book={book} />
    </section>
  );
}
