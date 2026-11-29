import type { RefObject } from 'react';
import type { RouteSession, WarnedResponsePoint } from '../../moves';
import { getPointKey, type BookWorkspace } from './bookWorkspace';
import { ChoiceForkRows } from './ChoiceForkRows';
import { MoveNodes } from './MoveNodes';
import { ResponsePointRow } from './ResponsePointRow';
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
 * 操作の下に記録した選択と、その後に相手が応答できる時点を並べる。
 */
export function MoveList({ session, dispatch, headingRef, book }: MoveListProps) {
  const nodes = new Map(session.nodes.map(node => [node.executable.id, node]));
  const { actions } = session;
  const points = groupPoints(session, book?.points ?? []);
  const problemOf = (key: string) => readForkProblem(book, key);
  return (
    <div className="MoveList">
      <h3 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {messages.movesHeading}
      </h3>
      <p className="MoveForm-problem" aria-live="polite">{book?.pointsProblem}</p>
      {actions.length === 0 ? <p className="MoveList-empty">{messages.noMoves}</p> : (
        <ol className="MoveList-actions">
          {actions.map((action, index) => (
            <li className="MoveList-action" key={action.nodeIds[0]}>
              <MoveNodes nodes={action.nodeIds.flatMap(id => nodes.get(id) ?? [])} />
              <ChoiceForkRows points={action.nodeIds.flatMap(id => book?.choices.get(id) ?? [])}
                position={index + 1} problemOf={problemOf} dispatch={dispatch} />
              {index === actions.length - 1 && (
                <div className="MoveList-undoArea">
                  <button type="button" className="MoveList-undo"
                    onClick={() => dispatch({ type: 'undo' })}>
                    {messages.undo}
                  </button>
                  <p className="MoveForm-problem" aria-live="polite">{book?.undoProblem}</p>
                </div>
              )}
              {points.get(index)?.map(point => (
                <ResponsePointRow key={getPointKey(point)} point={point} session={session}
                  problem={problemOf(getPointKey(point))} dispatch={dispatch} />
              ))}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
