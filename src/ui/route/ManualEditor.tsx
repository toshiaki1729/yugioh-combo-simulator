import type { ClauseOutcome, GameState } from '../../core';
import type { DraftQuestion, RouteSession } from '../../moves';
import { manualScreenMessages as messages } from './manualScreenMessages';
import type { MoveForm } from './moveFormState';
import { describeOperation, type OperationNames } from './operationRows';
import { QuestionOptions, type QuestionOptionsProps } from './QuestionOptions';
import { BoardZones } from './RouteBoard';
import { routeScreenMessages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { StepButtons, StepProblem } from './StepButtons';

// 下書きが操作の種類と並べて渡す、入力を終える・外すための答え。ボタンとして別に出す。
const endingIds: readonly string[] = ['finish', 'failed', 'remove'];

/** 操作の一覧を編集する段が受け取るもの。preview は下書きがここまでの操作を適用した盤面。 */
export interface ManualEditorProps {
  question: DraftQuestion;
  context: QuestionOptionsProps['context'];
  session: RouteSession;
  preview: { state: GameState; operations: ClauseOutcome['operations'] };
  form: Extract<MoveForm, { stage: 'draft' }>;
  canGoBack: boolean;
  dispatch: (action: RouteAction) => void;
}

function OperationList({ operations, names }: {
  operations: ClauseOutcome['operations']; names: OperationNames;
}) {
  const lines = operations.map(operation => describeOperation(operation, names))
    .filter(Boolean);
  return (
    <div className="ManualEditor-operations">
      <h4 className="ZoneList-heading">{messages.operationsHeading}</h4>
      {lines.length > 0 ? (
        <ol className="ManualEditor-list">
          {lines.map((line, index) => <li key={index}>{line}</li>)}
        </ol>
      ) : <p className="ZoneList-empty">{routeScreenMessages.empty}</p>}
    </div>
  );
}

/** 操作を 1 つずつ追加・最後から外し、ここまでの操作の一覧と、動かした後の盤面を出す。 */
export function ManualEditor({
  question, context, session, preview, form, canGoBack, dispatch,
}: ManualEditorProps) {
  const kinds = question.candidates.filter(candidate => !endingIds.includes(candidate.id));
  const endings = question.candidates.filter(candidate => endingIds.includes(candidate.id));
  const names: OperationNames = { getName: context.getName,
    getCardName: konamiId => session.getCard(konamiId)?.name
      ?? session.catalog.cards.find(card => card.konamiId === konamiId)?.name };
  const board = { state: preview.state, catalog: session.catalog, getCard: session.getCard };
  return (
    <>
      <OperationList operations={preview.operations} names={names} />
      <QuestionOptions question={{ ...question, candidates: kinds }} selection={form.selection}
        searchText={form.searchText} filterText={form.filterText} context={context}
        dispatch={dispatch} />
      <StepProblem text={form.problem} />
      <StepButtons primary="next" canGoBack={canGoBack} dispatch={dispatch}>
        {endings.map(({ id, label }) => (
          <button type="button" key={id} onClick={() => dispatch({ type: 'choose', id })}>
            {label}
          </button>
        ))}
      </StepButtons>
      <div className="ManualEditor-preview">
        <h4 className="ZoneList-heading">{messages.previewHeading}</h4>
        <BoardZones board={board} level={5} />
      </div>
    </>
  );
}
