import { useMemo, type RefObject } from 'react';
import {
  BASELINE_BRANCH_ID, compareBookBranch, readBookOutcome, readGoalRevision, type RouteBook,
} from '../../moves';
import { branchKey, type BranchId } from '../../core';
import type { BookWorkspace } from '../route/bookWorkspace';
import {
  branchScreenMessages as branchWords, type BranchStatus,
} from '../route/branchScreenMessages';
import { LandingView } from '../route/RouteLanding';
import { ComparisonBlocks } from './ComparisonBlocks';
import { replayComparisonSessions, type ComparisonSessions } from './comparisonSessions';
import { listComparisonBlocks } from './comparisonRows';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
import type { BranchComparison } from './comparisonSides';
import type { BookOutcome } from './goalRows';
import { goalScreenMessages as goalWords } from './goalScreenMessages';

/** 比較の表示が受け取るもの。names は枝の一覧と同じ表示名。 */
export interface ComparisonViewProps {
  book: BookWorkspace;
  id: BranchId;
  names: ReadonlyMap<BranchId, string>;
  headingRef: RefObject<HTMLHeadingElement>;
  onClose: () => void;
}

const statusOf: Record<BookOutcome['status'], BranchStatus> = {
  editing: 'editing', blocked: 'editing', stopped: 'stopped', landed: 'landing',
};

// 枝の状態・停止・印・無誘発ルートが変わったことなど、比べる前に知っておくこと。
function ComparisonNotes({ comparison }: { comparison: BranchComparison }) {
  const { after, before, stop } = comparison;
  return (
    <>
      {stop && <p className="GoalNotes-stopLabel">{stop.label}</p>}
      {stop && stop.reason && (
        <p className="GoalNotes-text">{goalWords.stopReasonText(stop.reason)}</p>
      )}
      {after.status === 'blocked' && <p className="Comparison-note">{words.blocked}</p>}
      {after.reply?.marked && <p className="GoalNotes-marked">{goalWords.marked}</p>}
      {comparison.baselineChanged && <p className="Comparison-note">{words.baselineChanged}</p>}
      {!before?.landing && <p className="Comparison-note">{words.noBaseline}</p>}
    </>
  );
}

// 同じ時点で同じ誘発に答えた枝を、止めた枝も含めて並べる（止めた応手を、すべての応手の失敗とはしない）。
function ReplyList({ comparison, names }: { comparison: BranchComparison;
  names: ReadonlyMap<BranchId, string> }) {
  if (comparison.replies.length < 2) return null;
  return (
    <div className="Comparison-block">
      <h5 className="ZoneList-heading">{words.repliesHeading}</h5>
      <ul className="Comparison-lines">
        {comparison.replies.map(reply => (
          <li key={reply.ref.id}>
            {words.replyRow(names.get(reply.ref.id) ?? reply.name,
              branchWords.statuses[statusOf[reply.status]],
              reply.evaluation?.summary ?? (reply.stop ? reply.stop.label : ''))}
            {reply.marked && <span className="GoalNotes-marked">{` ${goalWords.marked}`}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// 前の版の着地点の目標の文。着地したときの結果が無ければ（目標を後から決めた）、今の目標で
// 判定した結果を、その旨を添えて出す。
function describePreviousGoal(routeBook: RouteBook,
  previous: NonNullable<BranchComparison['after']['previousLanding']>) {
  if (previous.evaluation) return words.previousGoal(previous.evaluation.summary);
  const saved = routeBook.revisions[branchKey(previous.ref)];
  const current = saved && readBookOutcome(routeBook, saved).evaluation;
  return current && words.previousGoalNow(current.summary);
}

// 今の版が確かめ直しを待つ枝では、前の版の着地点を今の着地点と分けて、開いたときだけ見せる。
function PreviousLanding({ comparison, session, routeBook }: { comparison: BranchComparison;
  session: ComparisonSessions['previous']; routeBook: RouteBook }) {
  const previous = comparison.after.previousLanding;
  if (!previous) return null;
  const goal = describePreviousGoal(routeBook, previous);
  return (
    <details className="Comparison-previous">
      <summary>{words.previousLanding}</summary>
      {goal && <p className="Comparison-previousGoal">{goal}</p>}
      <LandingView session={session} landing={previous.landing} level={4} />
    </details>
  );
}

/** 枝の着地点を、着地したときに固定した無誘発ルートの着地点と、見出しの順に比べる。 */
export function ComparisonView({ book, id, names, headingRef, onClose }: ComparisonViewProps) {
  const routeBook = book.editor.book;
  const result = useMemo(() => compareBookBranch(routeBook, id), [routeBook, id]);
  // 各側の版を再生するのは、比較を開いたときと正本が変わったときだけにする。
  const { editor, sources } = book;
  const sessions = useMemo(() => (result.ok
    ? replayComparisonSessions({ editor, sources }, result.value) : undefined),
  [result, editor, sources]);
  const name = names.get(id) ?? '';
  const sides = { before: names.get(BASELINE_BRANCH_ID) ?? '', after: name };
  const hasGoals = readGoalRevision(routeBook.goals) !== undefined;
  return (
    <div className="Comparison">
      <h4 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {words.comparisonHeading(name)}
      </h4>
      {!result.ok ? <p className="MoveForm-problem">{result.diagnostic.reason}</p>
        : sessions && (
          <>
            <ComparisonNotes comparison={result.value} />
            <ComparisonBlocks names={sides}
              blocks={listComparisonBlocks(result.value, sessions, hasGoals)} />
            <ReplyList comparison={result.value} names={names} />
            <PreviousLanding comparison={result.value} session={sessions.previous}
              routeBook={routeBook} />
          </>
        )}
      <div className="MoveForm-buttons">
        <button type="button" onClick={onClose}>{words.close}</button>
      </div>
    </div>
  );
}
