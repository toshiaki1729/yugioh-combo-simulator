import { getBoardCardName, readMoveDraft, type RouteSession } from '../../moves';
import { describeDraftReason } from './candidateRows';
import { canGoBack, type MoveForm } from './moveFormState';
import { MoveNodes } from './MoveNodes';
import { QuestionOptions } from './QuestionOptions';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { StepButtons } from './StepButtons';

type DraftForm = Extract<MoveForm, { stage: 'draft' }>;

/** 下書きの段が受け取るもの。 */
export interface DraftStepProps {
  session: RouteSession;
  form: DraftForm;
  dispatch: (action: RouteAction) => void;
}

function Problem({ text }: { text: string }) {
  return <p className="MoveForm-problem" aria-live="polite">{text}</p>;
}

/** 下書きを今の盤面で読み直し、次の問い・止まった理由・記録する内容のどれかを出す。 */
export function DraftStep({ session, form, dispatch }: DraftStepProps) {
  const read = readMoveDraft(session, form.draft);
  const isBackable = canGoBack(form);
  if (read.kind === 'refusal') {
    return (
      <>
        <Problem text={describeDraftReason(read.diagnostic)} />
        <StepButtons canGoBack={isBackable} dispatch={dispatch} />
      </>
    );
  }
  if (read.kind === 'complete') {
    const nodes = read.result.kind === 'procedure' ? read.result.nodes : [];
    return (
      <>
        <div className="MoveForm-fieldset">
          <p className="MoveForm-legend">{messages.summaryLegend}</p>
          <MoveNodes nodes={nodes} />
        </div>
        <StepButtons primary="commit" canGoBack={isBackable} dispatch={dispatch} />
      </>
    );
  }
  const { question, preview } = read;
  const source = question.source
    && preview.state.cards.find(card => card.instanceId === question.source?.instanceId);
  const sourceName = source ? getBoardCardName(session, source.identity) : undefined;
  return (
    <>
      <QuestionOptions question={question} sourceName={sourceName} selection={form.selection}
        dispatch={dispatch} />
      <Problem text={form.problem} />
      <StepButtons primary="next" canGoBack={isBackable} dispatch={dispatch} />
    </>
  );
}
