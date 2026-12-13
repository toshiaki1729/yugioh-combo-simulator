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
import { listRevisionRows } from '../route/revisionWorkspace';
import { ComparisonBlocks } from './ComparisonBlocks';
import { replayComparisonSessions, type ComparisonSessions } from './comparisonSessions';
import { listComparisonBlocks } from './comparisonRows';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
import type { BranchComparison } from './comparisonSides';
import type { BookOutcome } from './goalRows';
import { goalScreenMessages as goalWords } from './goalScreenMessages';

/** 比べる相手。無誘発ルートか、分岐元の枝。 */
export type ComparisonTarget = 'baseline' | 'parent';

/** 比較の表示が受け取るもの。names は枝の一覧と同じ表示名。 */
export interface ComparisonViewProps {
  book: BookWorkspace;
  id: BranchId;
  /** 省くと無誘発ルートと比べる。 */
  against?: ComparisonTarget;
  names: ReadonlyMap<BranchId, string>;
  headingRef: RefObject<HTMLHeadingElement>;
  onClose: () => void;
}

const statusOf: Record<BookOutcome['status'], BranchStatus> = {
  editing: 'editing', blocked: 'editing', stopped: 'stopped', landed: 'landing',
};

interface NotesProps {
  comparison: BranchComparison;
  routeBook: RouteBook;
  sides: { before: string; after: string };
  against: ComparisonTarget;
}

// 比べている枝と版（着地点を記録したときに固定した版）。版は「前の版を見る」の一覧と同じ呼び名
// （「版 1」など）で示す。固定した版が見つからなければ出さない。
function ComparedRevision({ comparison, sides, routeBook }: Omit<NotesProps, 'against'>
  & { routeBook: RouteBook }) {
  const ref = comparison.before?.ref ?? comparison.baseline;
  if (!ref) return null;
  const rows = listRevisionRows(routeBook, ref.id);
  const name = rows.ok ? rows.value.find(row => row.revision === ref.revision)?.name : undefined;
  return <p className="Comparison-note">{words.comparedRevision(sides.before, name)}</p>;
}

// 手動処理で記録した手がある側を、違いの有無に関わらず示す。
function ManualNotes({ comparison, sides }: Omit<NotesProps, 'against' | 'routeBook'>) {
  const count = (side: 'before' | 'after') =>
    comparison[side]?.landing?.manualNodeIds.length ?? 0;
  return (['before', 'after'] as const).filter(side => count(side) > 0).map(side => (
    <p className="Comparison-note" key={side}>{words.manualSide(sides[side], count(side))}</p>
  ));
}

// 枝の状態・停止・印・比べる枝が変わったことなど、比べる前に知っておくこと。
function ComparisonNotes({ comparison, sides, against, routeBook }: NotesProps) {
  const { after, stop } = comparison;
  const missing = comparison.missingLanding?.reason ?? words.noBaseline;
  return (
    <>
      <ComparedRevision comparison={comparison} sides={sides} routeBook={routeBook} />
      {stop && <p className="GoalNotes-stopLabel">{stop.label}</p>}
      {stop && stop.reason && (
        <p className="GoalNotes-text">{goalWords.stopReasonText(stop.reason)}</p>
      )}
      {after.status === 'blocked' && <p className="Comparison-note">{words.blocked}</p>}
      {after.reply?.marked && <p className="GoalNotes-marked">{goalWords.marked}</p>}
      {comparison.baselineChanged && (
        <p className="Comparison-note">
          {against === 'parent' ? words.parentChanged : words.baselineChanged}
        </p>
      )}
      {!comparison.before?.landing && <p className="Comparison-note">{missing}</p>}
      <ManualNotes comparison={comparison} sides={sides} />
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

// 比べる相手の枝。分岐元と比べるときは、今の版の分岐元。
function readSourceId(routeBook: RouteBook, id: BranchId, against: ComparisonTarget) {
  const head = routeBook.revisions[branchKey({ id, revision: routeBook.heads[id] })];
  return against === 'parent' && head?.parent ? head.parent.id : BASELINE_BRANCH_ID;
}

/**
 * 枝の着地点を、着地したときに固定した無誘発ルートか分岐元の枝の着地点と、見出しの順に比べる。
 */
export function ComparisonView({ book, id, against = 'baseline', names, headingRef, onClose }:
  ComparisonViewProps) {
  const routeBook = book.editor.book;
  const result = useMemo(() => compareBookBranch(routeBook, id, against),
    [routeBook, id, against]);
  // 各側の版を再生するのは、比較を開いたときと正本が変わったときだけにする。
  const { editor, sources } = book;
  const sessions = useMemo(() => (result.ok
    ? replayComparisonSessions({ editor, sources }, result.value) : undefined),
  [result, editor, sources]);
  const name = names.get(id) ?? '';
  const sourceId = readSourceId(routeBook, id, against);
  const sides = { before: names.get(sourceId) ?? '', after: name };
  const hasGoals = readGoalRevision(routeBook.goals) !== undefined;
  return (
    <div className="Comparison">
      <h4 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {sourceId === BASELINE_BRANCH_ID ? words.comparisonHeading(name)
          : words.parentComparisonHeading(name, sides.before)}
      </h4>
      {!result.ok ? <p className="MoveForm-problem">{result.diagnostic.reason}</p>
        : sessions && (
          <>
            <ComparisonNotes comparison={result.value} sides={sides} against={against}
              routeBook={routeBook} />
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
