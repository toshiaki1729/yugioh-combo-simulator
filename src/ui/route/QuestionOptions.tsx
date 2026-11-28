import { useId } from 'react';
import type { DraftQuestion } from '../../moves';
import { listCandidateRows, type CandidateRow } from './candidateRows';
import { describeQuestion } from './questionLegends';
import type { RouteAction } from './routeWorkspace';

/** 下書きの問いを描くのに使うもの。sourceName は問いの元になったカードの表示名。 */
export interface QuestionOptionsProps {
  question: DraftQuestion;
  sourceName: string | undefined;
  selection: readonly string[];
  dispatch: (action: RouteAction) => void;
}

function OptionText({ row }: { row: CandidateRow }) {
  return (
    <span className="MoveForm-optionText">
      <span className="MoveForm-optionName">{row.text}</span>
      {row.note && <span className="MoveForm-note">{row.note}</span>}
      {row.reason && <span className="MoveForm-reason">{row.reason}</span>}
    </span>
  );
}

/** 1 つだけ選ぶ問いはラジオボタン、複数選べる問いはチェックボックスで候補を並べる。 */
export function QuestionOptions({
  question, sourceName, selection, dispatch,
}: QuestionOptionsProps) {
  const name = useId();
  const rows = listCandidateRows(question);
  const isMultiple = question.maximum > 1;
  function handleChange(id: string) {
    if (!isMultiple) {
      dispatch({ type: 'select', ids: [id] });
      return;
    }
    // 回答は候補の並び順にそろえ、チェックした順に左右されないようにする。
    const isSelected = selection.includes(id);
    const ids = rows.map(row => row.id)
      .filter(rowId => (rowId === id ? !isSelected : selection.includes(rowId)));
    dispatch({ type: 'select', ids });
  }
  return (
    <fieldset className="MoveForm-fieldset">
      <legend className="MoveForm-legend">{describeQuestion(question, sourceName)}</legend>
      {question.notice && <p className="MoveForm-notice">{question.notice}</p>}
      {rows.map(row => (
        <label className="MoveForm-option" key={row.id}>
          <input type={isMultiple ? 'checkbox' : 'radio'} name={name} value={row.id}
            checked={selection.includes(row.id)} onChange={() => handleChange(row.id)} />
          <OptionText row={row} />
        </label>
      ))}
    </fieldset>
  );
}
