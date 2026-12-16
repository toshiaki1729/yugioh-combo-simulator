import { branchKey, type BranchId, type Catalog, type DecodeResult } from '../../core';
import { libraryMessages, openSavedBranch, type LibraryRoute } from '../../library';
import { findBlockedAction } from '../../moves/bookHistory';
import type { CardDb } from '../cards/useCardDb';
import { readHeadOutcome } from '../goals/goalRows';
import { goalScreenMessages as goalWords } from '../goals/goalScreenMessages';
import { listBranchTree, type BranchTreeNode } from '../route/branchRows';
import { branchScreenMessages as branchWords } from '../route/branchScreenMessages';
import { SavedMoves } from '../route/DamagedRouteSection';
import { editScreenMessages as editWords } from '../route/editScreenMessages';
import { LandingView } from '../route/RouteLanding';
import { ViewerComparisons } from './ViewerComparisons';
import { ViewerRejudgment } from './ViewerRejudgment';
import { viewerMessages as words } from './viewerMessages';

/** 枝の段が受け取るもの。warned はこのデッキで警戒している誘発。 */
export interface ViewerBranchProps {
  route: LibraryRoute;
  id: BranchId;
  cardDb: CardDb;
  authored: DecodeResult<Catalog>;
  warned: readonly number[];
}

function findTreeNode(nodes: readonly BranchTreeNode[], id: BranchId): BranchTreeNode | undefined {
  for (const node of nodes) {
    const found = node.id === id ? node : findTreeNode(node.children, id);
    if (found) return found;
  }
}

// 枝の一覧の行と同じ印（状態・マスカン候補・確かめ直し・仮定）を、枝の見出しの下に出す。
function BranchMarks({ route, id }: Pick<ViewerBranchProps, 'route' | 'id'>) {
  const node = findTreeNode(listBranchTree(route.book), id);
  if (!node) return null;
  return (
    <div className="Viewer-marks">
      <p>{words.status(branchWords.statuses[node.status])}</p>
      {node.isMarked && <p className="GoalNotes-marked">{goalWords.marked}</p>}
      {node.needsReview && <p className="MoveList-review">{editWords.review}</p>}
      {node.assumptions.map(label => <p className="MoveNodes-labels" key={label}>{label}</p>)}
    </div>
  );
}

/**
 * 保存した枝を読むだけで出す。手順・判定・応答できる時点・着地点は記録から読み、再生できない枝も
 * 記録した手順と着地点を出す。比較と今の判定は、記録を変えずに別の欄で出す。
 */
export function ViewerBranch(props: ViewerBranchProps) {
  const { route, id, cardDb } = props;
  const outcome = readHeadOutcome(route.book, id);
  if (!outcome) return <p className="MoveForm-problem">{libraryMessages['branch-unavailable']}</p>;
  const revision = route.book.revisions[branchKey(outcome.ref)];
  const opened = openSavedBranch(route, id, cardDb.getCard);
  const replayProblem = opened.ok ? undefined : opened.diagnostic.reason;
  const repair = opened.ok && opened.value.repair;
  const firstReview = findBlockedAction(route.book, revision);
  return (
    <>
      <BranchMarks route={route} id={id} />
      {replayProblem && (
        <div className="Viewer-block">
          <p className="MoveForm-problem">{branchWords.unreplayable}</p>
          <p className="MoveNodes-reason">{replayProblem}</p>
        </div>
      )}
      {repair && <p className="MoveList-review">{editWords.repair(repair.firstActionIndex + 1)}</p>}
      {repair && repair.diagnostic && <p>{repair.diagnostic.reason}</p>}
      <SavedMoves route={route} id={id} cardDb={cardDb} warned={props.warned} revision={revision}
        replayProblem={replayProblem} firstReview={firstReview} />
      {outcome.landing && <LandingView recorded={outcome} catalog={route.catalog}
        landing={outcome.landing} breakdown={outcome.breakdown} evaluation={outcome.evaluation} />}
      {outcome.stop && <p className="GoalNotes-stopLabel">{outcome.stop.label}</p>}
      {outcome.stop?.reason && (
        <p className="GoalNotes-text">{goalWords.stopReasonText(outcome.stop.reason)}</p>
      )}
      <ViewerComparisons route={route} id={id} />
      <ViewerRejudgment route={route} id={id} cardDb={cardDb} authored={props.authored} />
    </>
  );
}
