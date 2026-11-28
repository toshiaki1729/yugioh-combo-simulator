import type { RefObject } from 'react';
import type { RouteSession } from '../../moves';
import { MoveNodes } from './MoveNodes';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';

/** 手順の一覧が受け取るもの。headingRef は取り消した後にフォーカスを移す見出し。 */
export interface MoveListProps {
  session: RouteSession;
  dispatch: (action: RouteAction) => void;
  headingRef: RefObject<HTMLHeadingElement>;
}

/** プレイヤー操作ごとに記録した手順を並べ、最後の操作だけを取り消せるようにする。 */
export function MoveList({ session, dispatch, headingRef }: MoveListProps) {
  const nodes = new Map(session.nodes.map(node => [node.executable.id, node]));
  const { actions } = session;
  return (
    <div className="MoveList">
      <h3 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {messages.movesHeading}
      </h3>
      {actions.length === 0 ? <p className="MoveList-empty">{messages.noMoves}</p> : (
        <ol className="MoveList-actions">
          {actions.map((action, index) => (
            <li className="MoveList-action" key={action.nodeIds[0]}>
              <MoveNodes nodes={action.nodeIds.flatMap(id => nodes.get(id) ?? [])} />
              {index === actions.length - 1 && (
                <button type="button" className="MoveList-undo"
                  onClick={() => dispatch({ type: 'undo' })}>
                  {messages.undo}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
