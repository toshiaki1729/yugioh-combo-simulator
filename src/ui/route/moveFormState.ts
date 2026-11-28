import {
  answerMoveDraft, backMoveDraft, readMoveDraft, startMoveDraft, type MoveDraft, type ProcedureKind,
  type RouteSession,
} from '../../moves';
import { describeDraftReason } from './candidateRows';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 操作の選び方。通常召喚・セットとエクストラデッキからの召喚は、先に方法を選ぶ。 */
export type MoveEntry = 'normalOrSet' | 'spellTrapSet' | 'extraSummon';

/** 入力欄の状態。下書きは回答列だけを持ち、問いと候補は描くたびに読み直す。 */
export type MoveForm =
  | { stage: 'idle' }
  | { stage: 'method'; entry: MoveEntry; selection: readonly string[]; problem: string }
  | { stage: 'draft'; entry: MoveEntry; draft: MoveDraft; selection: readonly string[];
      problem: string };

/** 方法を選ぶ段がある操作と、その選択肢。 */
export const entryMethods: Record<MoveEntry, readonly ProcedureKind[]> = {
  normalOrSet: ['normal', 'monsterSet'],
  spellTrapSet: ['spellTrapSet'],
  extraSummon: ['synchro', 'xyz', 'link'],
};

/** 操作を選んでいない状態。 */
export const idleForm: MoveForm = { stage: 'idle' };

function startDraft(entry: MoveEntry, procedure: ProcedureKind): MoveForm {
  const draft = startMoveDraft({ kind: 'procedure', procedure });
  return { stage: 'draft', entry, draft, selection: [], problem: '' };
}

/** 方法が一つに決まる操作は、すぐに下書きを始める。 */
export function startEntry(entry: MoveEntry): MoveForm {
  const methods = entryMethods[entry];
  if (methods.length === 1) return startDraft(entry, methods[0]);
  return { stage: 'method', entry, selection: [], problem: '' };
}

/** 選択を変えると、前の回答で出た理由を消す。 */
export function selectInForm(form: MoveForm, ids: readonly string[]): MoveForm {
  if (form.stage === 'idle') return form;
  return { ...form, selection: ids, problem: '' };
}

// 受け付けない回答は下書きに加えず、選択を残したまま理由を出す。
function answerQuestion(session: RouteSession, form: Extract<MoveForm, { stage: 'draft' }>) {
  const read = readMoveDraft(session, form.draft);
  if (read.kind !== 'question') return form;
  const draft = answerMoveDraft(form.draft, { kind: 'select', ids: form.selection });
  const next = readMoveDraft(session, draft);
  if (next.kind === 'refusal') return { ...form, problem: describeDraftReason(next.diagnostic) };
  return { ...form, draft, selection: [], problem: '' };
}

/** 次の段へ進む。進めたかどうかは、返した入力欄が変わったかで分かる。 */
export function advanceForm(session: RouteSession, form: MoveForm): MoveForm {
  if (form.stage === 'idle') return form;
  if (form.stage === 'draft') return answerQuestion(session, form);
  const [method] = form.selection;
  const procedure = entryMethods[form.entry].find(entry => entry === method);
  if (!procedure) return { ...form, problem: messages.selectOne };
  return startDraft(form.entry, procedure);
}

/** 一つ前の段へ戻り、そこで選んでいた答えを選んだ状態にする。 */
export function backForm(form: MoveForm): MoveForm {
  if (form.stage !== 'draft') return idleForm;
  const last = form.draft.answers.at(-1);
  if (last) {
    const selection = last.kind === 'select' ? last.ids : [];
    return { ...form, draft: backMoveDraft(form.draft), selection, problem: '' };
  }
  const { request } = form.draft;
  if (entryMethods[form.entry].length === 1 || request.kind !== 'procedure') return idleForm;
  return { stage: 'method', entry: form.entry, selection: [request.procedure], problem: '' };
}

/** 戻る先があるか。方法が一つの操作の最初の問いでは「やめる」だけを出す。 */
export function canGoBack(form: MoveForm) {
  if (form.stage !== 'draft') return false;
  return form.draft.answers.length > 0 || entryMethods[form.entry].length > 1;
}
