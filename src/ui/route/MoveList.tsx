import { useMemo, type RefObject } from 'react';
import { branchKey } from '../../core';
import type { RouteSession, WarnedResponsePoint } from '../../moves';
import type { BookWorkspace } from './bookWorkspace';
import { listBranchNames } from './branchRows';
import { listMarkedPoints } from '../goals/goalRows';
import { goalScreenMessages as goalWords } from '../goals/goalScreenMessages';
import { MoveActionRow } from './MoveActionRow';
import { RepairSuffix } from './RepairSuffix';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';

/**
 * 手順の一覧が受け取るもの。headingRef は取り消した後にフォーカスを移す見出し。book があれば、
 * 操作の後ろに相手が応答できる時点を並べ、取り消せなかった理由を出す。
 */
export interface MoveListProps {
  session: RouteSession;
  dispatch: (action: RouteAction) => void;
  headingRef: RefObject<HTMLHeadingElement>;
  book?: BookWorkspace;
}

// 応答できる時点は、その時点を開いたノードを含む操作の後ろに置く。
function groupPoints(session: RouteSession, points: readonly WarnedResponsePoint[]) {
  const actionOf = new Map<string, number>();
  session.actions.forEach((action, index) => action.nodeIds.forEach(id => actionOf.set(id, index)));
  const groups = new Map<number, WarnedResponsePoint[]>();
  for (const point of points) {
    const index = actionOf.get(point.nodeId);
    if (index === undefined) continue;
    groups.set(index, [...groups.get(index) ?? [], point]);
  }
  return groups;
}

function readForkProblem(book: BookWorkspace | undefined, key: string) {
  const problem = book?.forkProblem;
  return problem?.key === key ? problem.reason : '';
}

/**
 * プレイヤー操作ごとに記録した手順を並べ、最後の操作だけを取り消せるようにする。book があれば、
 * 操作ごとに訂正・挿入のボタンと記録した選択を、その後に相手が応答できる時点を並べ、確かめ直しが
 * 必要な枝では、その後に記録していた手順を読むだけで並べる。
 */
export function MoveList({ session, dispatch, headingRef, book }: MoveListProps) {
  const nodes = new Map(session.nodes.map(node => [node.executable.id, node]));
  const { actions } = session;
  const points = groupPoints(session, book?.points ?? []);
  const problemOf = (key: string) => readForkProblem(book, key);
  const routeBook = book?.editor.book;
  const marks = useMemo(() => (routeBook
    ? listMarkedPoints(routeBook, listBranchNames(routeBook)) : new Map<string, string[]>()),
  [routeBook]);
  const marksOf = (point: WarnedResponsePoint) => marks.get(`${point.nodeId}:${point.windowId}`)
    ?? [];
  // 止めた枝は、停止を解除するまで手順を変えず、そこから分岐もしない。手順は読めるまま残す。
  const isStopped = !!routeBook?.revisions[branchKey(book!.editor.ref)]?.stopped;
  return (
    <div className="MoveList">
      <h3 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {messages.movesHeading}
      </h3>
      <p className="MoveForm-problem" aria-live="polite">{book?.pointsProblem}</p>
      {isStopped && <p className="MoveForm-note">{goalWords.stoppedMoves}</p>}
      {actions.length === 0 ? <p className="MoveList-empty">{messages.noMoves}</p> : (
        <ol className="MoveList-actions">
          {actions.map((action, index) => (
            <MoveActionRow key={action.nodeIds[0]} session={session} index={index}
              nodes={action.nodeIds.flatMap(id => nodes.get(id) ?? [])}
              isLast={index === actions.length - 1} points={points.get(index) ?? []} book={book}
              problemOf={problemOf} marksOf={marksOf} isStopped={isStopped}
              dispatch={dispatch} />
          ))}
        </ol>
      )}
      {book && <RepairSuffix book={book} />}
    </div>
  );
}
