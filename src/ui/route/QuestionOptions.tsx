import { useId, type ChangeEvent } from 'react';
import type { DraftQuestion } from '../../moves';
import type { QuestionContext } from './actionWords';
import { CandidateList } from './CandidateList';
import {
  listCandidateRows, listSearchRows, shouldGroupByZone, type RowContext,
} from './candidateRows';
import { describeClauseLine, describeQuestion, isNoticeLegend } from './questionLegends';
import { questionMessages } from './questionMessages';
import type { RouteAction } from './routeWorkspace';

/** 下書きの問いを描くのに使うもの。context は見出しと候補の文を組み立てる材料。 */
export interface QuestionOptionsProps {
  question: DraftQuestion;
  context: QuestionContext & RowContext;
  selection: readonly string[];
  searchText: string;
  dispatch: (action: RouteAction) => void;
}

function NameSearchField({ text, hasResults, dispatch }: {
  text: string; hasResults: boolean; dispatch: (action: RouteAction) => void;
}) {
  const id = useId();
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    dispatch({ type: 'search', text: event.target.value });
  }
  return (
    <div className="MoveForm-search">
      <label htmlFor={id}>{questionMessages.searchLabel}</label>
      <input id={id} type="search" value={text} onChange={handleChange} />
      {text.trim() && !hasResults && (
        <p className="MoveForm-notice">{questionMessages.noSearchResult}</p>
      )}
    </div>
  );
}

// 節の結果や手動処理を尋ねる問いでは、どの処理についての問いかを 1 行で添える。
function readClauseLine(question: DraftQuestion, context: QuestionContext) {
  if (question.kind === 'clauseStatus') return describeClauseLine(question, context);
  if (question.kind === 'manualClause') return question.sourceText ?? '';
  return '';
}

/** 問いの見出し・注記・名前の検索欄と、候補の一覧を出す。 */
export function QuestionOptions({
  question, context, selection, searchText, dispatch,
}: QuestionOptionsProps) {
  const searchRows = question.search ? listSearchRows(question, searchText) : [];
  const rows = [...listCandidateRows(question, context), ...searchRows];
  const clauseLine = readClauseLine(question, context);
  return (
    <fieldset className="MoveForm-fieldset">
      <legend className="MoveForm-legend">{describeQuestion(question, context)}</legend>
      {question.notice && !isNoticeLegend(question) && (
        <p className="MoveForm-notice">{question.notice}</p>
      )}
      {clauseLine && <p className="MoveForm-notice">{clauseLine}</p>}
      {question.kind === 'triggerOrder' && (
        <p className="MoveForm-notice">{questionMessages.triggerHint}</p>
      )}
      {question.search && (
        <NameSearchField text={searchText}
          hasResults={(question.search(searchText).length) > 0} dispatch={dispatch} />
      )}
      <CandidateList question={question} rows={rows}
        isByZone={shouldGroupByZone(question, rows, context.phase)} selection={selection}
        dispatch={dispatch} />
    </fieldset>
  );
}
