import type { RouteSession } from '../../moves';
import type { BookWorkspace } from './bookWorkspace';
import { branchScreenMessages as words } from './branchScreenMessages';
import {
  findSwapPosition, getDecisionKey, getMoveKey, nameTrigger, orderHeadingKey, type BookDecision,
} from './decisionForks';
import type { RouteAction } from './routeWorkspace';

/** 自分の操作を選び直す行が受け取るもの。summary は操作の説明、position は何手目か。 */
export interface DecisionRowsProps {
  decision: BookDecision;
  book: BookWorkspace;
  session: RouteSession;
  summary: string;
  dispatch: (action: RouteAction) => void;
}

type Triggers = readonly (NonNullable<BookDecision['triggers']>[number] & { name: string })[];

function MoveButton({ triggers, order, position, offset, dispatch }: {
  triggers: Triggers; order: readonly number[]; position: number; offset: -1 | 1;
  dispatch: (action: RouteAction) => void; }) {
  if (findSwapPosition(triggers, order, position, offset) === undefined) return null;
  const trigger = order[position];
  return (
    <button type="button" data-focus-key={getMoveKey(trigger, offset)}
      aria-label={(offset < 0 ? words.moveEarlierLabel : words.moveLaterLabel)(
        triggers[trigger].name)}
      onClick={() => dispatch({ type: 'moveTrigger', position, offset })}>
      {offset < 0 ? words.moveEarlier : words.moveLater}
    </button>
  );
}

// 発動順の欄。上から順にチェーン 1、2… と積む見通しを、並べ替えのたびにそのまま示す。
function OrderEditor({ decision, book, session, dispatch }: Omit<DecisionRowsProps, 'summary'>) {
  const order = book.order!.order;
  const triggers = (decision.triggers ?? []).map(trigger => ({ ...trigger,
    name: nameTrigger(session, trigger) }));
  return (
    <div className="MoveList-order">
      <h4 className="MoveList-orderHeading" tabIndex={-1} data-focus-key={orderHeadingKey}>
        {words.orderHeading(decision.actionIndex + 1)}
      </h4>
      <p className="MoveForm-notice">{words.orderHint}</p>
      <ol className="MoveList-orderLinks">
        {order.map((trigger, position) => (
          <li key={trigger} className="MoveList-orderLink">
            <span>{words.orderLink(position + 1, triggers[trigger].isOwn
              ? triggers[trigger].name : words.opponentTrigger(triggers[trigger].name))}</span>
            {[-1, 1].map(offset => (
              <MoveButton key={offset} triggers={triggers} order={order} position={position}
                offset={offset as -1 | 1} dispatch={dispatch} />
            ))}
          </li>
        ))}
      </ol>
      <p className="MoveForm-problem" aria-live="polite">{book.order!.problem}</p>
      <div className="MoveForm-buttons">
        <button type="button" onClick={() => dispatch({ type: 'commitOrder' })}>
          {words.commitOrder}
        </button>
        <button type="button" onClick={() => dispatch({ type: 'cancelOrder' })}>
          {words.cancel}
        </button>
      </div>
    </div>
  );
}

/**
 * 自分の操作を選び直す「自分が別の操作をする枝を作る」と、同時に発動する自分の誘発効果の「誘発効果の発動順を
 * 変えた枝を作る」。始められなかった理由は、そのボタンの下に出す。
 */
export function DecisionRows({ decision, book, session, summary, dispatch }: DecisionRowsProps) {
  const { actionIndex, canChangeAction, triggers } = decision;
  const position = actionIndex + 1;
  const problemKey = book.forkProblem?.key;
  const isOrdering = book.order?.actionIndex === actionIndex;
  return (
    <div className="MoveList-editArea">
      <div className="MoveForm-buttons">
        {canChangeAction && (
          <button type="button" data-focus-key={getDecisionKey('action', actionIndex)}
            aria-label={words.decisionForkLabel(position, summary)}
            onClick={() => dispatch({ type: 'decisionFork', actionIndex })}>
            {words.decisionFork}
          </button>
        )}
        {triggers && !isOrdering && (
          <button type="button" data-focus-key={getDecisionKey('order', actionIndex)}
            aria-label={words.orderForkLabel(position, summary)}
            onClick={() => dispatch({ type: 'orderFork', actionIndex })}>
            {words.orderFork}
          </button>
        )}
      </div>
      <p className="MoveForm-problem" aria-live="polite">
        {problemKey === getDecisionKey('action', actionIndex) ? book.forkProblem!.reason : ''}
      </p>
      {isOrdering && <OrderEditor decision={decision} book={book} session={session}
        dispatch={dispatch} />}
    </div>
  );
}
