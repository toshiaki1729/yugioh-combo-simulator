import { commitMoveDraft } from '../../moves';
import { describeDraftReason } from './candidateRows';
import type { DraftContext, MoveForm } from './moveFormState';
import { MoveNodes } from './MoveNodes';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { StepButtons, StepProblem } from './StepButtons';

/** 記録する内容の段が受け取るもの。 */
export interface SummaryStepProps {
  context: DraftContext;
  form: Extract<MoveForm, { stage: 'draft' }>;
  canGoBack: boolean;
  dispatch: (action: RouteAction) => void;
}

/** すべての問いに答えた下書きを、記録したときと同じ手順で組み立てて見せる。 */
export function SummaryStep({ context, form, canGoBack, dispatch }: SummaryStepProps) {
  const { session, searchCards } = context;
  const result = commitMoveDraft(session, form.draft, searchCards);
  if (result.kind !== 'complete') {
    const reason = result.kind === 'refusal' ? describeDraftReason(result.diagnostic)
      : form.problem;
    return (
      <>
        <StepProblem text={reason} />
        <StepButtons canGoBack={canGoBack} dispatch={dispatch} />
      </>
    );
  }
  return (
    <>
      <div className="MoveForm-fieldset">
        <p className="MoveForm-legend">{messages.summaryLegend}</p>
        <MoveNodes nodes={result.session.nodes.slice(session.nodes.length)} />
      </div>
      <StepProblem text={form.problem} />
      <StepButtons primary="commit" canGoBack={canGoBack} dispatch={dispatch} />
    </>
  );
}
