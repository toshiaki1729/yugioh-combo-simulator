import type { HistoryNode } from '../../core';
import type { RouteSession, WarnedResponsePoint } from '../../moves';
import { getEditKey, summarizeAction } from './actionEditWorkspace';
import { getPointKey, type BookWorkspace } from './bookWorkspace';
import { ChoiceForkRows } from './ChoiceForkRows';
import { DecisionRows } from './DecisionRows';
import { editScreenMessages as words, type EditKind } from './editScreenMessages';
import { MoveNodes } from './MoveNodes';
import { ResponsePointRow } from './ResponsePointRow';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';

/** 手順の一覧の 1 つのプレイヤー操作が受け取るもの。index は開いている枝の操作の添字。 */
export interface MoveActionRowProps {
  session: RouteSession;
  index: number;
  nodes: readonly HistoryNode[];
  isLast: boolean;
  points: readonly WarnedResponsePoint[];
  book?: BookWorkspace;
  problemOf: (key: string) => string;
  /** 応答できる時点から分かれた枝のうち、「マスカン候補」の印を付けた枝の名前。 */
  marksOf?: (point: WarnedResponsePoint) => readonly string[];
  /** 止めた枝か。止めた枝では、手順を変える操作と、そこから分岐する操作を出さない。 */
  isStopped?: boolean;
  dispatch: (action: RouteAction) => void;
}

const editKinds: readonly EditKind[] = ['replace', 'insertBefore'];

// 訂正と挿入のボタン。何手目のどの操作かを名前に添え、始められなかった理由をその下に出す。
function EditButtons({ session, index, book, dispatch }: Pick<MoveActionRowProps,
  'session' | 'index' | 'book' | 'dispatch'>) {
  const summary = summarizeAction(session, index);
  const problem = editKinds.map(kind => book?.editProblem?.key === getEditKey(kind, index)
    ? book.editProblem.reason : '').find(Boolean) ?? '';
  return (
    <div className="MoveList-editArea">
      <div className="MoveForm-buttons">
        {editKinds.map(kind => (
          <button type="button" key={kind} data-focus-key={getEditKey(kind, index)}
            aria-label={words.buttonLabel(kind, index + 1, summary)}
            onClick={() => dispatch({ type: 'editAction', index, kind })}>
            {words.buttons[kind]}
          </button>
        ))}
      </div>
      <p className="MoveForm-problem" aria-live="polite">{problem}</p>
    </div>
  );
}

/**
 * 1 つのプレイヤー操作で記録した手順と、その操作の訂正・挿入、記録した選択の分岐、最後の操作の
 * 取り消し、その後に相手が応答できる時点。訂正・挿入を入力している操作には、その印を添える。
 */
export function MoveActionRow(props: MoveActionRowProps) {
  const { session, index, nodes, isLast, points, book, problemOf, marksOf, isStopped, dispatch }
    = props;
  const editing = book?.edit?.index === index ? words.editing[book.edit.kind] : '';
  return (
    <li className="MoveList-action">
      {editing && <p className="MoveList-editing">{editing}</p>}
      <MoveNodes nodes={nodes} />
      {!isStopped && (
        <ChoiceForkRows points={nodes.flatMap(node => book?.choices.get(node.executable.id) ?? [])}
          position={index + 1} problemOf={problemOf} dispatch={dispatch} />
      )}
      {book && !isStopped && (
        <EditButtons session={session} index={index} book={book} dispatch={dispatch} />
      )}
      {book && !isStopped && book.decisions.get(index) && (
        <DecisionRows decision={book.decisions.get(index)!} book={book} session={session}
          summary={summarizeAction(session, index)} dispatch={dispatch} />
      )}
      {isLast && !isStopped && (
        <div className="MoveList-undoArea">
          <button type="button" className="MoveList-undo"
            onClick={() => dispatch({ type: 'undo' })}>
            {messages.undo}
          </button>
          <p className="MoveForm-problem" aria-live="polite">{book?.undoProblem}</p>
        </div>
      )}
      {points.map(point => (
        <ResponsePointRow key={getPointKey(point)} point={point} session={session}
          problem={problemOf(getPointKey(point))} marks={marksOf?.(point)}
          canFork={!isStopped} dispatch={dispatch} />
      ))}
    </li>
  );
}
