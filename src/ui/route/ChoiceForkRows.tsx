import type { BookChoicePoint } from '../../moves';
import { branchScreenMessages as words } from './branchScreenMessages';
import { getChoiceKey } from './choiceForks';
import type { RouteAction } from './routeWorkspace';

/**
 * 1 つの操作で記録した選択の一覧が受け取るもの。position は手順の一覧での何手目か。problemOf は
 * 分岐を始められなかった理由。
 */
export interface ChoiceForkRowsProps {
  points: readonly BookChoicePoint[];
  position: number;
  problemOf: (key: string) => string;
  dispatch: (action: RouteAction) => void;
}

function ChoiceForkRow({ point, position, problem, dispatch }: {
  point: BookChoicePoint; position: number; problem: string;
  dispatch: (action: RouteAction) => void;
}) {
  const { nodeId, clauseKey, choiceKey, description, diagnostic } = point;
  function handleFork() {
    dispatch({ type: 'choiceFork', nodeId, clauseKey, choiceKey });
  }
  return (
    <li className="ChoiceFork">
      <span className="ChoiceFork-description">{words.choicePoint(description)}</span>
      {diagnostic ? <span className="ChoiceFork-reason">{diagnostic.reason}</span> : (
        <button type="button" data-focus-key={getChoiceKey(point)}
          aria-label={words.choiceForkLabel(position, description)} onClick={handleFork}>
          {words.choiceFork}
        </button>
      )}
      <p className="MoveForm-problem" aria-live="polite">{problem}</p>
    </li>
  );
}

// 同じ節の選択（対象と行き先など）が、同じ説明と同じ理由で選び直せないときは、1 行だけ出す。
function listShownPoints(points: readonly BookChoicePoint[]) {
  const seen = new Set<string>();
  return points.filter(({ description, diagnostic }) => {
    if (!diagnostic) return true;
    const key = JSON.stringify([description, diagnostic.reason]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * 操作の下に、記録した選択ごとに「解決時に別の選択をする枝を作る」を置く。選び直せない選択は、ボタンの代わりに
 * 理由を出す。
 */
export function ChoiceForkRows({ points, position, problemOf, dispatch }: ChoiceForkRowsProps) {
  if (points.length === 0) return null;
  return (
    <ul className="ChoiceFork-list">
      {listShownPoints(points).map(point => (
        <ChoiceForkRow key={getChoiceKey(point)} point={point} position={position}
          problem={problemOf(getChoiceKey(point))} dispatch={dispatch} />
      ))}
    </ul>
  );
}
