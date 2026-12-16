import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BranchId } from '../../core';
import type { LibraryRoute } from '../../library';
import { BASELINE_BRANCH_ID } from '../../moves';
import { comparisonScreenMessages as compareWords } from '../goals/comparisonScreenMessages';
import { ComparisonView, type ComparisonTarget } from '../goals/ComparisonView';
import { listParents } from '../goals/GoalSection';
import { listBranchNames } from '../route/branchRows';
import { viewerMessages as words } from './viewerMessages';

interface Props {
  route: LibraryRoute;
  id: BranchId;
}

// 比較を開いたら見出しへ、閉じたら開いたボタンへフォーカスを移す。DOM との同期だけを行う。
function useComparisonFocus(shown: ComparisonTarget | undefined) {
  const heading = useRef<HTMLHeadingElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const closed = useRef<ComparisonTarget>();
  useLayoutEffect(() => {
    if (shown) {
      heading.current?.focus();
      return;
    }
    const target = closed.current;
    closed.current = undefined;
    if (target) buttons.current?.querySelector<HTMLElement>(`[data-compare="${target}"]`)?.focus();
  }, [shown]);
  return { heading, buttons, closed };
}

/**
 * 枝の比較。無誘発ルートとの比較と、ほかの枝から分かれた枝では分岐元の枝との比較も開ける。
 * 比較の結果と見出しは編集画面と同じ ComparisonView が、保存した記録だけから作る。
 */
export function ViewerComparisons({ route, id }: Props) {
  const headingId = useId();
  const { book, catalog } = route;
  const [shown, setShown] = useState<ComparisonTarget>();
  const names = useMemo(() => listBranchNames(book), [book]);
  const parent = useMemo(() => listParents(book, names).get(id), [book, names, id]);
  const focus = useComparisonFocus(shown);
  if (id === BASELINE_BRANCH_ID) return null;
  const name = names.get(id) ?? '';
  function close() {
    focus.closed.current = shown;
    setShown(undefined);
  }
  return (
    <section className="Viewer-block" aria-labelledby={headingId}>
      <h3 className="RouteSection-subheading" id={headingId}>{words.compareHeading}</h3>
      {shown ? (
        <ComparisonView book={book} catalog={catalog} id={id} against={shown} names={names}
          headingRef={focus.heading} onClose={close} />
      ) : (
        <div className="Viewer-line" ref={focus.buttons}>
          <button type="button" data-compare="baseline" aria-label={compareWords.compareLabel(name)}
            onClick={() => setShown('baseline')}>{compareWords.compare}</button>
          {parent && (
            <button type="button" data-compare="parent"
              aria-label={compareWords.compareParentLabel(name, parent)}
              onClick={() => setShown('parent')}>{compareWords.compareParent}</button>
          )}
        </div>
      )}
    </section>
  );
}
