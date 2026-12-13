import { useMemo, type RefObject } from 'react';
import {
  compareBookBranch, readBookOutcome, readGoalRevision, type RouteBook,
} from '../../moves';
import { branchKey, type BranchId, type Catalog } from '../../core';
import {
  branchScreenMessages as branchWords, type BranchStatus,
} from '../route/branchScreenMessages';
import { LandingView } from '../route/RouteLanding';
import { ComparisonBlocks } from './ComparisonBlocks';
import { listComparisonBlocks } from './comparisonRows';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
import type { BranchComparison } from './comparisonSides';
import type { BookOutcome } from './goalRows';
import { goalScreenMessages as goalWords } from './goalScreenMessages';

/** 比べる相手。無誘発ルートか、分岐元の枝。 */
export type ComparisonTarget = 'baseline' | 'parent';

/** 比較の表示が受け取るもの。names は枝の一覧と同じ表示名。 */
export interface ComparisonViewProps {
  book: RouteBook;
  catalog: Catalog;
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
  sides: { before: string; after: string };
  against: ComparisonTarget;
}

// 手動処理で記録した手がある側を、違いの有無に関わらず示す。
function ManualNotes({ comparison, sides }: Omit<NotesProps, 'against'>) {
  return (['before', 'after'] as const).map(side => {
    const outcome = comparison[side];
    if (!outcome) return null;
    const count = outcome.landing?.manualNodeIds.length;
    const labels = outcome.labels.filter(label => !outcome.assumptions.includes(label));
    const notes = [];
    if (count) notes.push(words.manualSide(sides[side], count));
    if (comparison.incomplete && labels.length) notes.push(words.sideLabels(sides[side], labels));
    return notes.map(note => <p className="Comparison-note" key={note}>{note}</p>);
  });
}

// 枝の状態・停止・印・比べる枝が変わったことなど、比べる前に知っておくこと。
function ComparisonNotes({ comparison, sides, against }: NotesProps) {
  const { after, stop, incomplete, comparedRevision, missingLanding } = comparison;
  const diagnostic = comparedRevision?.diagnostic;
  return (
    <>
      {incomplete && <p className="Comparison-note">{incomplete.reason}</p>}
      {comparedRevision && <p className="Comparison-note">
        {words.comparedRevision(sides.before, comparedRevision.name)}
      </p>}
      {diagnostic && <p className="Comparison-note">{diagnostic.reason}</p>}
      {missingLanding && missingLanding.code !== diagnostic?.code && (
        <p className="Comparison-note">{missingLanding.reason}</p>
      )}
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
function PreviousLanding({ comparison, catalog, routeBook }: { comparison: BranchComparison;
  catalog: Catalog; routeBook: RouteBook }) {
  const previous = comparison.after.previousLanding;
  if (!previous) return null;
  const goal = describePreviousGoal(routeBook, previous);
  return (
    <details className="Comparison-previous">
      <summary>{words.previousLanding}</summary>
      {goal && <p className="Comparison-previousGoal">{goal}</p>}
      <LandingView recorded={previous} catalog={catalog} landing={previous.landing} level={4} />
    </details>
  );
}

/**
 * 枝の着地点を、着地したときに固定した無誘発ルートか分岐元の枝の着地点と、見出しの順に比べる。
 */
export function ComparisonView({ book: routeBook, catalog, id, against = 'baseline', names,
  headingRef, onClose }: ComparisonViewProps) {
  const result = useMemo(() => compareBookBranch(routeBook, id, against),
    [routeBook, id, against]);
  const name = names.get(id) ?? '';
  const fallback = against === 'parent' ? words.unknownParent : words.baseline;
  const pinnedName = result.ok ? result.value.comparedRevision?.branchName : undefined;
  const sides = { before: pinnedName?.replace(/。$/u, '') ?? fallback, after: name };
  const hasGoals = readGoalRevision(routeBook.goals) !== undefined;
  return (
    <div className="Comparison">
      <h4 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {against === 'baseline' ? words.comparisonHeading(name)
          : words.parentComparisonHeading(name, sides.before)}
      </h4>
      {!result.ok ? <p className="MoveForm-problem">{result.diagnostic.reason}</p>
        : (
          <>
            <ComparisonNotes comparison={result.value} sides={sides} against={against} />
            <ComparisonBlocks names={sides}
              blocks={listComparisonBlocks(result.value, catalog, hasGoals)} />
            <ReplyList comparison={result.value} names={names} />
            <PreviousLanding comparison={result.value} catalog={catalog}
              routeBook={routeBook} />
          </>
        )}
      <div className="MoveForm-buttons">
        <button type="button" onClick={onClose}>{words.close}</button>
      </div>
    </div>
  );
}
