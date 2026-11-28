import {
  answerMoveDraft, backMoveDraft, readMoveDraft, startMoveDraft, type DraftAnswer,
  type DraftQuestion, type DraftRequest, type MoveDraft, type NameSearch, type ProcedureKind,
  type RouteSession,
} from '../../moves';
import { describeDraftReason } from './candidateRows';
import { questionMessages } from './questionMessages';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 手順の入力。通常召喚・セットとエクストラデッキからの召喚は、先に方法を選ぶ。 */
export type ProcedureEntry = 'normalOrSet' | 'spellTrapSet' | 'extraSummon';

/** 操作の選び方。効果の発動はチェーンの途中でも同じ入力で、解決はリンクごとに続ける。 */
export type MoveEntry = ProcedureEntry | 'activation' | 'resolution';

/** 入力欄の状態。下書きは回答列だけを持ち、問いと候補は描くたびに読み直す。 */
export type MoveForm =
  | { stage: 'idle' }
  | { stage: 'method'; entry: ProcedureEntry; selection: readonly string[]; problem: string }
  | { stage: 'draft'; entry: MoveEntry; draft: MoveDraft; selection: readonly string[];
      /** 名前で探す欄に入力した文字。 */
      searchText: string; problem: string };

/** 下書きを読み直すのに使うもの。searchCards はカードデータの名前検索。 */
export interface DraftContext {
  session: RouteSession;
  searchCards: NameSearch | undefined;
}

/** 方法を選ぶ段がある操作と、その選択肢。 */
export const entryMethods: Record<ProcedureEntry, readonly ProcedureKind[]> = {
  normalOrSet: ['normal', 'monsterSet'],
  spellTrapSet: ['spellTrapSet'],
  extraSummon: ['synchro', 'xyz', 'link'],
};

const effectRequests: Record<Exclude<MoveEntry, ProcedureEntry>, DraftRequest> = {
  activation: { kind: 'activation' }, resolution: { kind: 'resolution' },
};

/** 操作を選んでいない状態。 */
export const idleForm: MoveForm = { stage: 'idle' };

function isProcedureEntry(entry: MoveEntry): entry is ProcedureEntry {
  return Object.hasOwn(entryMethods, entry);
}

/** 今答える問い。手順や解決が完成した後に、誘発効果の発動順を尋ねることもある。 */
export function readOpenQuestion(read: ReturnType<typeof readMoveDraft>):
  DraftQuestion | undefined {
  if (read.kind === 'question') return read.question;
  if (read.kind === 'complete') return read.optionalQuestion;
}

function readDraft({ session, searchCards }: DraftContext, draft: MoveDraft) {
  return readMoveDraft(session, draft, searchCards);
}

// 解決時の節の結果は「適用した」を選んだ状態で始め、そのまま「次へ」で進めるようにする。
function prepareSelection(question: DraftQuestion | undefined): readonly string[] {
  const isApply = question?.kind === 'clauseStatus'
    && question.candidates.some(candidate => candidate.id === 'apply');
  return isApply ? ['apply'] : [];
}

function startDraft(context: DraftContext, entry: MoveEntry, draft: MoveDraft): MoveForm {
  const selection = prepareSelection(readOpenQuestion(readDraft(context, draft)));
  return { stage: 'draft', entry, draft, selection, searchText: '', problem: '' };
}

/** 方法が一つに決まる操作と効果の入力は、すぐに下書きを始める。 */
export function startEntry(context: DraftContext, entry: MoveEntry): MoveForm {
  if (!isProcedureEntry(entry)) {
    return startDraft(context, entry, startMoveDraft(effectRequests[entry]));
  }
  const methods = entryMethods[entry];
  if (methods.length === 1) {
    return startDraft(context, entry, startMoveDraft({ kind: 'procedure', procedure: methods[0] }));
  }
  return { stage: 'method', entry, selection: [], problem: '' };
}

/** 選択を変えると、前の回答で出た理由を消す。 */
export function selectInForm(form: MoveForm, ids: readonly string[]): MoveForm {
  if (form.stage === 'idle') return form;
  return { ...form, selection: ids, problem: '' };
}

/** 名前で探す欄の文字を変える。 */
export function searchInForm(form: MoveForm, text: string): MoveForm {
  if (form.stage !== 'draft') return form;
  return { ...form, searchText: text, problem: '' };
}

// 名前の行（デッキの名前・検索結果）を選んだときは、個体ではなくカード名で答える。
function buildAnswer(question: DraftQuestion, form: Extract<MoveForm, { stage: 'draft' }>):
  DraftAnswer {
  const [id] = form.selection;
  const rows = [...question.candidates, ...question.search?.(form.searchText) ?? []];
  const named = form.selection.length === 1 ? rows.find(row => row.id === id && !row.card
    && row.konamiId !== undefined) : undefined;
  if (named) return { kind: 'name', konamiId: named.konamiId! };
  return { kind: 'select', ids: form.selection };
}

// 受け付けない回答は下書きに加えず、選択を残したまま理由を出す。
function answerQuestion(context: DraftContext, form: Extract<MoveForm, { stage: 'draft' }>) {
  const question = readOpenQuestion(readDraft(context, form.draft));
  if (!question) return form;
  const { minimum, maximum } = question;
  if (form.selection.length < minimum || form.selection.length > maximum) {
    return { ...form, problem: questionMessages.countProblem(minimum, maximum) };
  }
  const draft = answerMoveDraft(form.draft, buildAnswer(question, form));
  const next = readDraft(context, draft);
  if (next.kind === 'refusal') return { ...form, problem: describeDraftReason(next.diagnostic) };
  const selection = prepareSelection(readOpenQuestion(next));
  return { ...form, draft, selection, searchText: '', problem: '' };
}

/** 次の段へ進む。進めたかどうかは、返した入力欄が変わったかで分かる。 */
export function advanceForm(context: DraftContext, form: MoveForm): MoveForm {
  if (form.stage === 'idle') return form;
  if (form.stage === 'draft') return answerQuestion(context, form);
  const [method] = form.selection;
  const procedure = entryMethods[form.entry].find(entry => entry === method);
  if (!procedure) return { ...form, problem: messages.selectOne };
  return startDraft(context, form.entry, startMoveDraft({ kind: 'procedure', procedure }));
}

// 検索で選んだ名前は、戻ったときにも見えるように、その名前で探した状態にする。
function restoreSearch(context: DraftContext, draft: MoveDraft, konamiId: number) {
  const question = readOpenQuestion(readDraft(context, draft));
  if (question?.candidates.some(candidate => candidate.id === String(konamiId))) return '';
  return context.session.getCard(konamiId)?.name ?? '';
}

function readSelection(answer: DraftAnswer) {
  if (answer.kind === 'select') return answer.ids;
  return answer.kind === 'name' ? [String(answer.konamiId)] : [];
}

/** 一つ前の段へ戻り、そこで選んでいた答えを選んだ状態にする。 */
export function backForm(context: DraftContext, form: MoveForm): MoveForm {
  if (form.stage !== 'draft') return idleForm;
  const last = form.draft.answers.at(-1);
  if (last) {
    const draft = backMoveDraft(form.draft);
    const searchText = last.kind === 'name' ? restoreSearch(context, draft, last.konamiId) : '';
    return { ...form, draft, selection: readSelection(last), searchText, problem: '' };
  }
  const { request } = form.draft;
  if (!canChooseMethod(form.entry) || request.kind !== 'procedure') return idleForm;
  return { stage: 'method', entry: form.entry, selection: [request.procedure], problem: '' };
}

function canChooseMethod(entry: MoveEntry): entry is ProcedureEntry {
  return isProcedureEntry(entry) && entryMethods[entry].length > 1;
}

/** 戻る先があるか。方法が一つの操作と効果の最初の問いでは「やめる」だけを出す。 */
export function canGoBack(form: MoveForm) {
  if (form.stage !== 'draft') return false;
  return form.draft.answers.length > 0 || canChooseMethod(form.entry);
}

/** 解決したリンクの下に、まだ解決していないリンクが残っていれば、次のリンクの解決を始める。 */
export function continueResolution(context: DraftContext): MoveForm {
  const links = context.session.state.chain?.links ?? [];
  if (!links.some(row => row.status !== 'resolved')) return idleForm;
  return startEntry(context, 'resolution');
}
