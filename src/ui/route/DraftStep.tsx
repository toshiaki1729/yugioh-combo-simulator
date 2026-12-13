import type { ReactNode } from 'react';
import { findEffectDefinition, type GameState, type InstanceId } from '../../core';
import { readMoveDraft, type DraftQuestion } from '../../moves';
import type { QuestionContext } from './actionWords';
import { isUnknownOpponentCard, nameRouteCard } from './cardNames';
import type { RowContext } from './candidateRows';
import { describeResolvingLink } from './chainRows';
import { ManualEditor } from './ManualEditor';
import {
  canGoBack, readContinuation, readOpenQuestion, type DraftContext, type MoveForm,
} from './moveFormState';
import { QuestionOptions } from './QuestionOptions';
import { describeRefusal } from './refusalReasons';
import { ResponseCardOptions } from './ResponseCardOptions';
import type { RouteAction } from './routeWorkspace';
import { StepButtons, StepContinuation, StepProblem } from './StepButtons';
import { SummaryStep } from './SummaryStep';
import { AmountStep, ManualNotesStep } from './TextAnswerSteps';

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
  function findCard(instanceId: InstanceId | undefined) {
    return instanceId === undefined ? undefined
      : (state.cards.find(row => row.instanceId === instanceId)
        ?? session.state.cards.find(row => row.instanceId === instanceId));
  }
  function getName(instanceId: InstanceId | undefined) {
    const card = findCard(instanceId);
    return card && nameRouteCard(session, card);
  }
  const isAnonymous = (instanceId: InstanceId) => findCard(instanceId)?.identity.kind
    === 'anonymous';
  function isUnknownOpponent(instanceId: InstanceId) {
    const card = findCard(instanceId);
    return card !== undefined && isUnknownOpponentCard(card);
  }
  // 下書きが手札の候補として並べた個体が、途中の盤面では手札にないなら、同名カードの代表。
  const isHandRepresentative = (instanceId: InstanceId) => {
    const card = findCard(instanceId);
    return card !== undefined && card.location.zone !== 'hand';
  };
  return { phase, clause, getName, isAnonymous, isUnknownOpponent, isHandRepresentative,
    canGroup: phase === 'procedure' };
}

type Preview = ReturnType<typeof readMoveDraft>['preview'];

// 問いの種類ごとの入力欄。操作の一覧の編集は、追加・終了・外すのボタンを自分で並べる。
function QuestionStep({ context, form, question, preview, isBackable, dispatch }: DraftStepProps & {
  question: DraftQuestion; preview: Preview; isBackable: boolean;
}) {
  const questionContext = buildQuestionContext(context, form, question, preview.state);
  if (question.kind === 'manualClause') {
    return <ManualEditor question={question} context={questionContext} session={context.session}
      preview={preview} form={form} canGoBack={isBackable} dispatch={dispatch} />;
  }
  const text = { question, context: questionContext, inputs: form.inputs, dispatch };
  let body: ReactNode;
  if (question.kind === 'manualNotes') {
    body = <ManualNotesStep {...text} session={context.session} selection={form.selection} />;
  } else if (question.kind === 'amount') body = <AmountStep {...text} />;
  else if (question.cardGroups) {
    body = <ResponseCardOptions question={{ ...question, cardGroups: question.cardGroups }}
      form={form} context={context} dispatch={dispatch} />;
  } else {
    body = <QuestionOptions question={question} selection={form.selection}
      searchText={form.searchText} filterText={form.filterText} context={questionContext}
      dispatch={dispatch} />;
  }
  const continuation = form.problem ? form.continuation?.options : undefined;
  return (
    <>
      {body}
      <StepProblem text={form.problem} />
      <StepContinuation options={continuation} dispatch={dispatch} />
      <StepButtons primary="next" canGoBack={isBackable} dispatch={dispatch} />
    </>
  );
}

/** 下書きを今の盤面で読み直し、次の問い・止まった理由・記録する内容のどれかを出す。 */
export function DraftStep({ context, form, dispatch }: DraftStepProps) {
  const read = readMoveDraft(context.session, form.draft, context.searchCards);
  const isBackable = canGoBack(form);
  const resolving = form.draft.request.kind === 'resolution'
    ? describeResolvingLink(context.session) : '';
  // 置ける場所が 1 か所だけで下書きが置き場所を決めたときは、その文をこの後の段にも添える。
  const placement = read.preview.automaticPlacement;
  const heading = (
    <>
      {context.forkHeading && <p className="MoveForm-context">{context.forkHeading}</p>}
      {context.edit && <p className="MoveForm-context">{context.edit.staged.heading}</p>}
      {resolving && <p className="MoveForm-context">{resolving}</p>}
      {placement && <p className="MoveForm-notice">{placement}</p>}
    </>
  );
  if (read.kind === 'refusal') {
    return (
      <>
        {heading}
        <StepProblem text={describeRefusal(read.diagnostic, context.session)} />
        <StepContinuation options={readContinuation(read)?.options} dispatch={dispatch} />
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
  return (
    <>
      {heading}
      <QuestionStep context={context} form={form} question={question} preview={read.preview}
        isBackable={isBackable} dispatch={dispatch} />
    </>
  );
}
