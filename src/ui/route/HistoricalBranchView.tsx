import type { HistoricalBranch } from './bookWorkspace';
import { branchScreenMessages as words } from './branchScreenMessages';
import { HistoricalMoves } from './MoveNodes';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 再生できない枝を開いたとき、理由と、記録した手順の表示文だけを出す。編集の操作は置かない。 */
export function HistoricalBranchView({ view }: { view: HistoricalBranch }) {
  const { actions, reason } = view;
  return (
    <div className="MoveList">
      <p className="MoveForm-problem">{actions ? words.unreplayable : words.unviewable}</p>
      <p className="MoveNodes-reason">{reason}</p>
      {actions && (
        <>
          <h3 className="RouteSection-subheading">{messages.movesHeading}</h3>
          {actions.length === 0 ? <p className="MoveList-empty">{messages.noMoves}</p> : (
            <ol className="MoveList-actions">
              {actions.map(group => (
                <li className="MoveList-action" key={group[0]?.nodeId}>
                  <HistoricalMoves views={group} />
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  );
}
