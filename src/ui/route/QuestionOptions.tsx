import { useId, type ChangeEvent } from 'react';
import type { DraftQuestion } from '../../moves';
import type { QuestionContext } from './actionWords';
import { canFilterRows, filterCandidateRows } from './candidateFilter';
import { CandidateList } from './CandidateList';
import {
  listCandidateRows, listDisplayedRows, listSearchRows, shouldGroupByZone, type CandidateRow,
  type RowContext,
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
  /** 多い候補を絞り込む欄の文字。省くと空として扱う。 */
  filterText?: string;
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

// 候補が多い問いの上に置く絞り込みの欄。合う候補の数を、入力のたびに読み上げる。
function CandidateFilterField({ text, shown, total, dispatch }: {
  text: string; shown: number; total: number; dispatch: (action: RouteAction) => void;
}) {
  const id = useId();
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    dispatch({ type: 'filter', text: event.target.value });
  }
  const status = shown === 0 ? questionMessages.noFilterResult
    : questionMessages.filterCount(shown, total);
  return (
    <div className="MoveForm-filter">
      <label htmlFor={id}>{questionMessages.filterLabel}</label>
      <input id={id} type="search" value={text} onChange={handleChange} />
      <p className="MoveForm-notice MoveForm-filterStatus" aria-live="polite">
        {text.trim() ? status : ''}
      </p>
    </div>
  );
}

// 節の結果や手動処理を尋ねる問いでは、どの処理についての問いかを 1 行で添える。
function readClauseLine(question: DraftQuestion, context: QuestionContext) {
  if (question.kind === 'clauseStatus') return describeClauseLine(question, context);
  if (question.kind === 'manualClause') return question.sourceText ?? '';
  return '';
}

// 誘発効果を選んだ順に、チェーン 1 から積んだときのチェーンを示す。選び直すたびに読み上げる。
function TriggerChain({ rows, selection }: { rows: readonly CandidateRow[];
  selection: readonly string[] }) {
  const links = selection.flatMap((id, index) => {
    const row = rows.find(entry => entry.id === id);
    return row ? [questionMessages.triggerLink(index + 1, row.text)] : [];
  });
  return (
    <p className="MoveForm-notice" aria-live="polite">
      {links.length > 0 ? questionMessages.triggerChain(links) : ''}
    </p>
  );
}

/** 問いの見出し・注記・名前の検索欄と、候補の一覧を出す。 */
export function QuestionOptions({
  question, context, selection, searchText, filterText = '', dispatch,
}: QuestionOptionsProps) {
  const searchRows = question.search ? listSearchRows(question, searchText) : [];
  const candidateRows = listCandidateRows(question, context);
  const isByZone = shouldGroupByZone(question, [...candidateRows, ...searchRows], context.phase);
  // 絞り込むのは下書きの候補だけ。名前で探して見つけた行は、探した結果としてそのまま出す。
  const displayed = listDisplayedRows(question, candidateRows, isByZone);
  const isFilterable = canFilterRows(displayed);
  const shown = isFilterable ? filterCandidateRows(displayed, filterText, selection) : displayed;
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
      {isFilterable && (
        <CandidateFilterField text={filterText} shown={shown.length} total={displayed.length}
          dispatch={dispatch} />
      )}
      <CandidateList question={question} rows={[...shown, ...searchRows]} isByZone={isByZone}
        selection={selection} dispatch={dispatch} />
      {question.kind === 'triggerOrder' && (
        <TriggerChain rows={candidateRows} selection={selection} />
      )}
    </fieldset>
  );
}
