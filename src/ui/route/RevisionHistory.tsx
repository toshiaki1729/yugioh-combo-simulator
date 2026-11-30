import { useId } from 'react';
import { branchKey, type HistoricalView } from '../../core';
import { readBookOutcome, viewBookRevision } from '../../moves';
import type { BookWorkspace, RevisionPanel } from './bookWorkspace';
import { getBranchName } from './branchRows';
import { historyKeys } from './editActions';
import { editScreenMessages as words } from './editScreenMessages';
import { HistoricalMoves } from './MoveNodes';
import { describeRevisionRow, listRevisionRows, type RevisionRow } from './revisionWorkspace';
import { LandingView } from './RouteLanding';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';

interface PanelProps {
  book: BookWorkspace;
  history: RevisionPanel;
  dispatch: (action: RouteAction) => void;
}

// 訂正で止まった手を含む操作には、手順の一覧と同じく「確かめ直しが必要」を付ける。
function ViewedMoves({ actions }: { actions: readonly (readonly HistoricalView[])[] }) {
  if (actions.length === 0) return <p className="MoveList-empty">{messages.noMoves}</p>;
  return (
    <ol className="MoveList-actions">
      {actions.map((group, index) => (
        <li className="MoveList-action" key={group[0]?.nodeId ?? index}>
          {group.some(view => view.operationsApplied === false) && (
            <p className="MoveList-review">{words.review}</p>
          )}
          <HistoricalMoves views={group} />
        </li>
      ))}
    </ol>
  );
}

/** 読むだけで表示する 1 つの版。今の版でなければ「この版に戻す」を置く。 */
function ViewedRevision({ book, history, row, dispatch }: PanelProps & { row: RevisionRow }) {
  const headingId = useId();
  const ref = { id: history.id, revision: row.revision };
  const viewed = viewBookRevision(book.editor.book, ref);
  const saved = book.editor.book.revisions[branchKey(ref)];
  const outcome = saved && readBookOutcome(book.editor.book, saved);
  const text = describeRevisionRow(row);
  function handleRestore() {
    dispatch({ type: 'restoreRevision', revision: row.revision });
  }
  return (
    <section className="RevisionHistory-viewed" aria-labelledby={headingId}>
      <h4 className="RouteSection-subheading" id={headingId} tabIndex={-1}
        data-focus-key={historyKeys.viewed}>
        {words.viewedHeading(text)}
      </h4>
      <p className="MoveForm-note">{words.viewedNote}</p>
      {!row.isCurrent && (
        <button type="button" className="RevisionHistory-restore"
          aria-label={words.restoreLabel(row.number)} onClick={handleRestore}>
          {words.restore}
        </button>
      )}
      <p className="MoveForm-problem" aria-live="polite">{history.problem}</p>
      {viewed.ok ? (
        <>
          <h5 className="ZoneList-heading">{messages.movesHeading}</h5>
          <ViewedMoves actions={viewed.value.actions} />
          {viewed.value.landing && (
            <LandingView session={book.editor.session} landing={viewed.value.landing}
              level={4} evaluation={outcome?.evaluation} breakdown={outcome?.breakdown} />
          )}
        </>
      ) : <p className="MoveForm-problem">{words.unviewable(viewed.diagnostic.reason)}</p>}
    </section>
  );
}

function RevisionList({ rows, history, dispatch }: Omit<PanelProps, 'book'> & {
  rows: readonly RevisionRow[];
}) {
  return (
    <ul className="RevisionHistory-list">
      {rows.map(row => (
        <li className="RevisionHistory-row" key={row.revision}
          aria-current={row.revision === history.viewed || undefined}>
          <span className="RevisionHistory-name">{describeRevisionRow(row)}</span>
          {row.isCurrent && <span className="BranchTree-status">{words.currentRevision}</span>}
          <button type="button" aria-label={words.viewRevisionLabel(describeRevisionRow(row))}
            onClick={() => dispatch({ type: 'viewRevision', revision: row.revision })}>
            {words.viewRevision}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * 「前の版を見る」で開く、枝の版の一覧。新しい版から並べ、選んだ版を読むだけで表示する。開いている
 * 間は、編集の欄（盤面・入力欄・手順）の代わりに出す。
 */
export function RevisionHistory({ book, history, dispatch }: PanelProps) {
  const rows = listRevisionRows(book.editor.book, history.id);
  const viewed = rows.ok ? rows.value.find(row => row.revision === history.viewed) : undefined;
  return (
    <div className="RevisionHistory">
      <h4 className="RouteSection-subheading" tabIndex={-1} data-focus-key={historyKeys.panel}>
        {words.historyHeading(getBranchName(book.editor.book, history.id))}
      </h4>
      {rows.ok ? <RevisionList rows={rows.value} history={history} dispatch={dispatch} />
        : <p className="MoveForm-problem">{words.historyProblem(rows.diagnostic.reason)}</p>}
      <div className="MoveForm-buttons">
        <button type="button" onClick={() => dispatch({ type: 'hideHistory' })}>
          {words.closeHistory}
        </button>
      </div>
      {viewed && <ViewedRevision book={book} history={history} row={viewed}
        dispatch={dispatch} />}
    </div>
  );
}
