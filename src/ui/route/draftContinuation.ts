import { answerMoveDraft, readMoveDraft } from '../../moves';
import { describeDraftReason } from './candidateRows';
import {
  prepareSelection, readContinuation, readOpenQuestion, type DraftContext, type MoveForm,
} from './moveFormState';

/** 続け方を示したときに、フォーカスを移す先（最初の続け方のボタン）の data-focus-key。 */
export const continuationKey = 'continuation';

/**
 * 止めた下書きを、選んだ続け方（「その他」の 1 枚の仮定など）で続ける。入力欄に残した下書きが
 * あればそれに、無ければ今の下書き（描いたときに止まった下書き）に答える。
 */
export function continueInForm(context: DraftContext, form: MoveForm, id: string): MoveForm {
  if (form.stage !== 'draft') return form;
  const base = form.continuation?.draft ?? form.draft;
  const draft = answerMoveDraft(base, { kind: 'select', ids: [id] });
  const next = readMoveDraft(context.session, draft, context.searchCards);
  if (next.kind === 'refusal') {
    return { ...form, problem: describeDraftReason(next.diagnostic),
      continuation: readContinuation(next) };
  }
  return { ...form, draft, selection: prepareSelection(readOpenQuestion(next)), searchText: '',
    filterText: '', problem: '', continuation: undefined };
}
