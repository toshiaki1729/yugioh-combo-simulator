import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { branchKey, type BranchId, type Catalog } from '../../core';
import { BASELINE_BRANCH_ID, getBookBranchName, readGoalRevision, type RouteBook }
  from '../../moves';
import { listBranchNames } from '../route/branchRows';
import type { RouteAction, RouteWorkspace } from '../route/routeWorkspace';
import { comparisonScreenMessages as compareWords } from './comparisonScreenMessages';
import { ComparisonView, type ComparisonTarget } from './ComparisonView';
import { GoalEditor } from './GoalEditor';
import { describeCondition } from './goalRows';
import { goalScreenMessages as words } from './goalScreenMessages';
import './GoalSection.css';

/** 目標と比較の欄が受け取るもの。dispatch は展開の入力と同じ状態を一度だけ更新する。 */
export interface GoalSectionProps {
  route: RouteWorkspace;
  dispatch: (action: RouteAction) => void;
}

/** 開いている比較。枝と、比べる相手（無誘発ルートか分岐元の枝）。 */
interface Compared {
  readonly id: BranchId;
  readonly against: ComparisonTarget;
}

function getCompareKey({ id, against }: Compared) {
  return `${id}:${against}`;
}

// 比較を開いたら見出しへ、閉じたら開いたボタンへフォーカスを移す。DOM との同期だけを行う。
function useComparisonFocus(shown: Compared | undefined) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const closed = useRef<string>();
  useLayoutEffect(() => {
    if (shown) {
      headingRef.current?.focus();
      return;
    }
    const key = closed.current;
    closed.current = undefined;
    if (key) listRef.current?.querySelector<HTMLElement>(`[data-compare="${key}"]`)?.focus();
  }, [shown]);
  return { headingRef, listRef,
    markClosed: (compared: Compared) => { closed.current = getCompareKey(compared); } };
}

interface CompareListProps {
  ids: readonly BranchId[];
  names: ReadonlyMap<BranchId, string>;
  /** 無誘発ルートのほかの枝から分かれた枝の、分岐元の枝。 */
  parents: ReadonlyMap<BranchId, string>;
  listRef: RefObject<HTMLUListElement>;
  onOpen: (compared: Compared) => void;
}

// 無誘発ルートのほかの今の枝を並べ、枝ごとに「無誘発ルートと比べる」を置く。ほかの枝から分かれた
// 枝には「分岐元の枝と比べる」も置く。
function CompareList({ ids, names, parents, listRef, onOpen }: CompareListProps) {
  if (ids.length === 0) return <p className="MoveList-empty">{compareWords.noBranches}</p>;
  return (
    <ul className="GoalSection-branches" ref={listRef}>
      {ids.map(id => {
        const name = names.get(id) ?? '';
        const parent = parents.get(id);
        return (
          <li className="GoalSection-branch" key={id}>
            <span>{name}</span>
            <button type="button" data-compare={getCompareKey({ id, against: 'baseline' })}
              aria-label={compareWords.compareLabel(name)}
              onClick={() => onOpen({ id, against: 'baseline' })}>
              {compareWords.compare}
            </button>
            {parent && (
              <button type="button" data-compare={getCompareKey({ id, against: 'parent' })}
                aria-label={compareWords.compareParentLabel(name, parent)}
                onClick={() => onOpen({ id, against: 'parent' })}>
                {compareWords.compareParent}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** 無誘発ルートのほかの枝から分かれた枝ごとの、比べる分岐元の枝の表示名。 */
export function listParents(routeBook: RouteBook, names: ReadonlyMap<BranchId, string>) {
  const parents = new Map<BranchId, string>();
  for (const id of names.keys()) {
    const row = routeBook.revisions[branchKey({ id, revision: routeBook.heads[id] })];
    const parent = row?.parent;
    if (!parent || parent.id === BASELINE_BRANCH_ID) continue;
    const pin = row.landing?.parent ?? row.stopped?.parent;
    const pinned = pin && routeBook.revisions[branchKey(pin)];
    let label = names.get(parent.id);
    if (pin && routeBook.heads[parent.id] !== pin.revision) {
      label = pinned && getBookBranchName(pinned).replace(/。$/u, '');
    }
    parents.set(id, label ?? compareWords.unknownParent);
  }
  return parents;
}

interface ComparisonAreaProps {
  book: RouteBook;
  catalog: Catalog;
}

function ComparisonArea({ book: routeBook, catalog }: ComparisonAreaProps) {
  const [compared, setCompared] = useState<Compared>();
  const names = useMemo(() => listBranchNames(routeBook), [routeBook]);
  const ids = [...names.keys()].filter(id => id !== BASELINE_BRANCH_ID);
  const parents = useMemo(() => listParents(routeBook, names), [routeBook, names]);
  const shown = compared && routeBook.heads[compared.id] ? compared : undefined;
  const { headingRef, listRef, markClosed } = useComparisonFocus(shown);
  function handleClose() {
    if (shown) markClosed(shown);
    setCompared(undefined);
  }
  return (
    <div className="GoalSection-comparison">
      <h3 className="RouteSection-subheading">{compareWords.heading}</h3>
      {shown ? (
        <ComparisonView book={routeBook} catalog={catalog} id={shown.id} against={shown.against}
          names={names} headingRef={headingRef} onClose={handleClose} />
      ) : <CompareList ids={ids} names={names} parents={parents} listRef={listRef}
        onOpen={setCompared} />}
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
      <ComparisonArea book={book.editor.book} catalog={book.sources.authored} />
    </section>
  );
}

/** 再生できる枝がなくても、目標と比較は保存した記録から読む。 */
export function ReadOnlyGoalSection({ book, catalog }: ComparisonAreaProps) {
  const headingId = useId();
  const tiers = readGoalRevision(book.goals)?.tiers ?? [];
  return (
    <section className="GoalSection" aria-labelledby={headingId}>
      <h2 id={headingId}>{words.heading}</h2>
      <h3 className="RouteSection-subheading">{words.goalsHeading}</h3>
      {tiers.length === 0 ? <p className="MoveList-empty">{words.noGoals}</p> : (
        <ol className="GoalEditor-tiers">
          {tiers.map((tier, index) => (
            <li className="GoalEditor-tier" key={index}>
              <h4 className="ZoneList-heading">{tier.name}</h4>
              {tier.conditions.map((condition, number) =>
                <p key={number}>{describeCondition(condition.alternatives)}</p>)}
            </li>
          ))}
        </ol>
      )}
      <ComparisonArea book={book} catalog={catalog} />
    </section>
  );
}
