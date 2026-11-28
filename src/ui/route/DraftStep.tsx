import { findEffectDefinition, type GameState, type InstanceId } from '../../core';
import { getBoardCardName, readMoveDraft, type DraftQuestion } from '../../moves';
import type { QuestionContext } from './actionWords';
import { describeDraftReason, type RowContext } from './candidateRows';
import { describeResolvingLink } from './chainRows';
import { canGoBack, readOpenQuestion, type DraftContext, type MoveForm } from './moveFormState';
import { QuestionOptions } from './QuestionOptions';
import type { RouteAction } from './routeWorkspace';
import { StepButtons, StepProblem } from './StepButtons';
import { SummaryStep } from './SummaryStep';

type DraftForm = Extract<MoveForm, { stage: 'draft' }>;

/** 下書きの段が受け取るもの。 */
export interface DraftStepProps {
  context: DraftContext;
  form: DraftForm;
  dispatch: (action: RouteAction) => void;
}

// 候補の名前は、下書きが途中まで動かした盤面から読む。
function buildQuestionContext({ session }: DraftContext, form: DraftForm, question: DraftQuestion,
  state: GameState): QuestionContext & RowContext {
  const phase = form.draft.request.kind;
  const definition = question.effect && findEffectDefinition(session.catalog, question.effect);
  const clause = definition?.clauses.find(entry => entry.key === question.clauseKey);
  function getName(instanceId: InstanceId | undefined) {
    const card = instanceId === undefined ? undefined
      : (state.cards.find(row => row.instanceId === instanceId)
        ?? session.state.cards.find(row => row.instanceId === instanceId));
    return card && getBoardCardName(session, card.identity);
  }
  return { phase, clause, getName, canGroup: phase === 'procedure' };
}

/** 下書きを今の盤面で読み直し、次の問い・止まった理由・記録する内容のどれかを出す。 */
export function DraftStep({ context, form, dispatch }: DraftStepProps) {
  const read = readMoveDraft(context.session, form.draft, context.searchCards);
  const isBackable = canGoBack(form);
  const resolving = form.draft.request.kind === 'resolution'
    ? describeResolvingLink(context.session) : '';
  const heading = resolving && <p className="MoveForm-context">{resolving}</p>;
  if (read.kind === 'refusal') {
    return (
      <>
        {heading}
        <StepProblem text={describeDraftReason(read.diagnostic)} />
        <StepButtons canGoBack={isBackable} dispatch={dispatch} />
      </>
    );
  }
  const question = readOpenQuestion(read);
  if (!question) {
    return (
      <>
        {heading}
        <SummaryStep context={context} form={form} canGoBack={isBackable} dispatch={dispatch} />
      </>
    );
  }
  // 手動処理の入力はまだ無いため、自動で処理できない部分では戻るかやめるだけを出す。
  const isManual = question.kind === 'manualClause';
  return (
    <>
      {heading}
      <QuestionOptions question={question} selection={form.selection} searchText={form.searchText}
        context={buildQuestionContext(context, form, question, read.preview.state)}
        dispatch={dispatch} />
      <StepProblem text={form.problem} />
      <StepButtons primary={isManual ? undefined : 'next'} canGoBack={isBackable}
        dispatch={dispatch} />
    </>
  );
}
