import { useId } from 'react';
import type { DraftCandidate, DraftQuestion } from '../../moves';
import { CardSearchPanel } from '../cards/CardSearch';
import type { CardSearchResult } from '../cards/CardSearchResults';
import { branchScreenMessages as words } from './branchScreenMessages';
import { describeDraftReason } from './candidateRows';
import type { DraftContext, MoveForm } from './moveFormState';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';

/** 相手が発動するカードの問いが受け取るもの。 */
export interface ResponseCardOptionsProps {
  question: DraftQuestion & { cardGroups: NonNullable<DraftQuestion['cardGroups']> };
  form: Extract<MoveForm, { stage: 'draft' }>;
  context: DraftContext;
  dispatch: (action: RouteAction) => void;
}

// 確かめられない誘発には足りない事実を、選ぶと断られるカードにはその理由を、名前の下に添える。
// 選択肢の名前はカード名のままにし、理由は説明として読み上げる。
function CardOption({ name, candidate, isChecked, dispatch }: {
  name: string; candidate: DraftCandidate; isChecked: boolean;
  dispatch: (action: RouteAction) => void;
}) {
  const reasonId = useId();
  const reason = candidate.diagnostic ?? candidate.finding;
  return (
    <div className="MoveForm-optionText">
      <label className="MoveForm-option">
        <input type="radio" name={name} value={candidate.id} checked={isChecked}
          aria-describedby={reason ? reasonId : undefined}
          onChange={() => dispatch({ type: 'select', ids: [candidate.id] })} />
        <span className="MoveForm-optionName">{candidate.label}</span>
      </label>
      {reason && <span className="MoveForm-reason" id={reasonId}>
        {describeDraftReason(reason)}</span>}
    </div>
  );
}

// 検索で選んだカードは、戻ってきたときも選んだ状態の行として見えるようにする。
function findSearchedCard({ question, form }: Pick<ResponseCardOptionsProps, 'question' | 'form'>) {
  const [id] = form.selection;
  if (!id || question.cardGroups.some(group => group.candidates.some(row => row.id === id))) {
    return undefined;
  }
  return question.search?.(form.searchText).find(row => row.id === id);
}

/**
 * 下書きが渡す順に「警戒している誘発」「定義のある誘発」「確かめられない誘発」（空のものは下書きが
 * 省く）と、いつも最後の「名前で探す」。最後のグループ（下書きが候補を渡さないもの）は、カード検索
 * から選ぶ。どれも 1 つのラジオボタンの組として選ぶ。
 */
export function ResponseCardOptions({ question, form, context, dispatch }:
  ResponseCardOptionsProps) {
  const name = useId();
  const groups = question.cardGroups;
  const searchGroup = groups.at(-1);
  const listed = groups.slice(0, -1);
  const searched = findSearchedCard({ question, form });
  function renderChoose({ card }: CardSearchResult) {
    return (
      <button type="button" aria-label={words.chooseLabel(card.name)}
        onClick={() => dispatch({ type: 'chooseName', konamiId: card.konamiId, name: card.name })}>
        {words.choose}
      </button>
    );
  }
  const isChecked = (row: DraftCandidate) => form.selection.includes(row.id);
  return (
    <fieldset className="MoveForm-fieldset">
      <legend className="MoveForm-legend">{question.legendText}</legend>
      {listed.map(group => (
        <div className="MoveForm-group" key={group.label}>
          <p className="MoveForm-groupHeading">{group.label}</p>
          {group.candidates.length === 0 && <p className="MoveForm-notice">{messages.empty}</p>}
          {group.candidates.map(row => <CardOption key={row.id} name={name} candidate={row}
            isChecked={isChecked(row)} dispatch={dispatch} />)}
        </div>
      ))}
      {searchGroup && (
        <div className="MoveForm-group">
          <p className="MoveForm-groupHeading">{searchGroup.label}</p>
          {searched && <CardOption name={name} candidate={searched} isChecked
            dispatch={dispatch} />}
          {context.cardSearch && <CardSearchPanel {...context.cardSearch}
            renderActions={renderChoose} />}
        </div>
      )}
    </fieldset>
  );
}
