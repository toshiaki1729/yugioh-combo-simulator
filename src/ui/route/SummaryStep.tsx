import { useMemo } from 'react';
import { commitMoveDraft } from '../../moves';
import { previewEdit } from './actionEditWorkspace';
import { describeDraftReason } from './candidateRows';
import { EditPreviewLists } from './EditBranchLists';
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

// 訂正・挿入では、記録する前に、全ての枝を確かめ直して直す枝を求める。重いので下書きごとに一度だけ。
function useDraftSummary({ session, searchCards, edit }: DraftContext,
  form: SummaryStepProps['form']) {
  const result = useMemo(() => commitMoveDraft(session, form.draft, searchCards),
    [session, form.draft, searchCards]);
  const staged = edit?.staged, openId = edit?.openId;
  const preview = useMemo(() => (staged && openId && result.kind === 'complete'
    ? previewEdit(staged, result.session, openId) : undefined), [staged, openId, result]);
  return { result, preview };
}

/** すべての問いに答えた下書きを、記録したときと同じ手順で組み立てて見せる。 */
export function SummaryStep({ context, form, canGoBack, dispatch }: SummaryStepProps) {
  const { session } = context;
  const { result, preview } = useDraftSummary(context, form);
  if (result.kind !== 'complete' || (preview && !preview.ok)) {
    let reason = form.problem;
    if (result.kind === 'refusal') reason = describeDraftReason(result.diagnostic);
    else if (preview && !preview.ok) reason = describeDraftReason(preview.diagnostic);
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
        {preview?.ok && <EditPreviewLists names={preview.value.names} />}
      </div>
      <StepProblem text={form.problem} />
      <StepButtons primary="commit" canGoBack={canGoBack} dispatch={dispatch} />
    </>
  );
}
