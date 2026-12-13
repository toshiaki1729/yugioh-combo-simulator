import {
  answerMoveDraft, backMoveDraft, readMoveDraft, startMoveDraft,
  type DraftQuestion, type DraftRequest, type MoveDraft, type NameSearch, type ProcedureKind,
  type RouteSession,
} from '../../moves';
import type { BranchId } from '../../core';
import type { CardSearchPanelProps } from '../cards/CardSearch';
import type { StagedEdit } from './actionEditWorkspace';
import {
  buildDraftAnswer, emptyInputs, restoreAnswer, type DraftInputs, type InputField,
} from './draftAnswers';
import { buildManualRequest, readManualRequest } from './manualFormState';
import { describeRefusal } from './refusalReasons';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 手順の入力。通常召喚・セットとエクストラデッキからの召喚は、先に方法を選ぶ。 */
export type ProcedureEntry = 'normalOrSet' | 'spellTrapSet' | 'extraSummon';

/**
 * 操作の選び方。効果の発動はチェーンの途中でも同じ入力で、解決はリンクごとに続ける。
 * specialProcedure は、カードに書かれた方法での特殊召喚（召喚の手順を定義したカードだけ）。
 */
export type MoveEntry = ProcedureEntry | 'activation' | 'resolution' | 'specialProcedure'
  | 'manual';

/** 入力欄の状態。下書きは回答列だけを持ち、問いと候補は描くたびに読み直す。 */
export type MoveForm =
  | { stage: 'idle' }
  | { stage: 'method'; entry: ProcedureEntry; selection: readonly string[]; problem: string }
  /** 手動処理で記録する内容の種類と、効果の名前を決める段。 */
  | { stage: 'manualStart'; selection: readonly string[]; label: string; problem: string }
  | { stage: 'draft'; entry: MoveEntry; draft: MoveDraft; selection: readonly string[];
      /** 名前で探す欄に入力した文字。 */
      searchText: string;
      /** 多い候補を絞り込む欄に入力した文字。問いが変わると空に戻す。 */
      filterText: string; problem: string; inputs: DraftInputs;
      /** 止めた理由とともに、下書きが続ける方法（「その他」の 1 枚の仮定など）を返したとき。 */
      continuation?: DraftContinuation };

/** 止めた下書きの続け方。draft は止めた答えまでを含む下書きで、続けるときはこれに答える。 */
export interface DraftContinuation {
  draft: MoveDraft;
  options: readonly { id: string; label: string }[];
}

/** 下書きを読み直すのに使うもの。searchCards はカードデータの名前検索。 */
export interface DraftContext {
  session: RouteSession;
  searchCards: NameSearch | undefined;
  /** 相手の発動のカードを名前で探す欄。枝を持つ展開でだけある。 */
  cardSearch?: CardSearchPanelProps;
  /** 分岐の下書きのとき、分岐する時点か選び直す選択の説明。 */
  forkHeading?: string;
  /** 訂正・挿入の入力のとき、直す操作と開いている枝。記録する前に直す枝を示す。 */
  edit?: { staged: StagedEdit; openId: BranchId };
}

/** 方法を選ぶ段がある操作と、その選択肢。 */
export const entryMethods: Record<ProcedureEntry, readonly ProcedureKind[]> = {
  normalOrSet: ['normal', 'monsterSet'],
  spellTrapSet: ['spellTrapSet'],
  extraSummon: ['synchro', 'xyz', 'link'],
};

const effectRequests: Record<'activation' | 'resolution' | 'specialProcedure', DraftRequest> = {
  activation: { kind: 'activation' }, resolution: { kind: 'resolution' },
  specialProcedure: { kind: 'specialProcedure' },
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

/** 解決時の節の結果は「適用した」を選んだ状態で始め、そのまま「次へ」で進めるようにする。 */
export function prepareSelection(question: DraftQuestion | undefined): readonly string[] {
  const isApply = question?.kind === 'clauseStatus'
    && question.candidates.some(candidate => candidate.id === 'apply');
  return isApply ? ['apply'] : [];
}

function startDraft(context: DraftContext, entry: MoveEntry, draft: MoveDraft): MoveForm {
  const selection = prepareSelection(readOpenQuestion(readDraft(context, draft)));
  return { stage: 'draft', entry, draft, selection, searchText: '', filterText: '', problem: '',
    inputs: emptyInputs };
}

/** 止めた結果が続け方を持っていれば、その下書きと選択肢を入力欄に残す。 */
export function readContinuation(read: ReturnType<typeof readMoveDraft>):
  DraftContinuation | undefined {
  if (read.kind !== 'refusal' || !('continuation' in read) || !read.continuation) return;
  const options = read.continuation.candidates.map(({ id, label }) => ({ id, label: label ?? '' }));
  return { draft: read.draft, options };
}

/** 呼び出し元が用意した下書き（分岐の相手の発動など）から、入力欄を始める。 */
export function startDraftEntry(context: DraftContext, entry: MoveEntry, draft: MoveDraft) {
  return startDraft(context, entry, draft);
}

/** 方法が一つに決まる操作と効果の入力は、すぐに下書きを始める。 */
export function startEntry(context: DraftContext, entry: MoveEntry): MoveForm {
  if (entry === 'manual') return { stage: 'manualStart', selection: [], label: '', problem: '' };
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
  if (form.stage !== 'draft') return { ...form, selection: ids, problem: '' };
  return { ...form, selection: ids, problem: '', continuation: undefined };
}

/** 名前で探す欄の文字を変える。 */
export function searchInForm(form: MoveForm, text: string): MoveForm {
  if (form.stage !== 'draft') return form;
  return { ...form, searchText: text, problem: '', continuation: undefined };
}

/** カード検索の結果から 1 枚を選ぶ。その名前で探した結果から選んだのと同じ答えにする。 */
export function chooseNameInForm(form: MoveForm, konamiId: number, name: string): MoveForm {
  if (form.stage !== 'draft') return form;
  return { ...form, selection: [String(konamiId)], searchText: name, problem: '',
    continuation: undefined };
}

/** 候補を絞り込む欄の文字を変える。選んである候補と、受け付けなかった理由はそのまま残す。 */
export function filterInForm(form: MoveForm, text: string): MoveForm {
  if (form.stage !== 'draft') return form;
  return { ...form, filterText: text };
}

/** 文字の入力欄を変える。効果の名前は手動処理を始める段にだけある。 */
export function inputInForm(form: MoveForm, field: InputField, value: string): MoveForm {
  if (form.stage === 'manualStart' && field === 'label') return { ...form, label: value };
  if (form.stage !== 'draft' || field === 'label') return form;
  return { ...form, inputs: { ...form.inputs, [field]: value }, problem: '' };
}

// 受け付けない回答は下書きに加えず、選択と入力を残したまま理由を出す。
function answerQuestion(context: DraftContext, form: Extract<MoveForm, { stage: 'draft' }>) {
  const question = readOpenQuestion(readDraft(context, form.draft));
  if (!question) return form;
  const built = buildDraftAnswer(question, form);
  if ('problem' in built) return { ...form, problem: built.problem };
  const draft = answerMoveDraft(form.draft, built.answer);
  const next = readDraft(context, draft);
  if (next.kind === 'refusal') {
    return { ...form, problem: describeRefusal(next.diagnostic, context.session),
      continuation: readContinuation(next) };
  }
  const selection = prepareSelection(readOpenQuestion(next));
  return { ...form, draft, selection, searchText: '', filterText: '', problem: '',
    continuation: undefined, inputs: { ...form.inputs, amount: '' } };
}

function advanceManualStart(context: DraftContext,
  form: Extract<MoveForm, { stage: 'manualStart' }>): MoveForm {
  const request = buildManualRequest(context.session, form.selection[0], form.label);
  if (!request) return { ...form, problem: messages.selectOne };
  return startDraft(context, 'manual', startMoveDraft(request));
}

/** 次の段へ進む。進めたかどうかは、返した入力欄が変わったかで分かる。 */
export function advanceForm(context: DraftContext, form: MoveForm): MoveForm {
  if (form.stage === 'idle') return form;
  if (form.stage === 'draft') return answerQuestion(context, form);
  if (form.stage === 'manualStart') return advanceManualStart(context, form);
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

/** 一つ前の段へ戻り、そこで選んでいた答えを選んだ状態にする。 */
export function backForm(context: DraftContext, form: MoveForm): MoveForm {
  if (form.stage !== 'draft') return idleForm;
  const last = form.draft.answers.at(-1);
  if (last) {
    const draft = backMoveDraft(form.draft);
    const searchText = last.kind === 'name' ? restoreSearch(context, draft, last.konamiId) : '';
    return { ...form, draft, ...restoreAnswer(last, form.inputs), searchText, filterText: '',
      problem: '', continuation: undefined };
  }
  const { request } = form.draft;
  const manual = readManualRequest(request);
  if (manual) {
    return { stage: 'manualStart', selection: [manual.kind], label: manual.label, problem: '' };
  }
  if (!canChooseMethod(form.entry) || request.kind !== 'procedure') return idleForm;
  return { stage: 'method', entry: form.entry, selection: [request.procedure], problem: '' };
}

function canChooseMethod(entry: MoveEntry): entry is ProcedureEntry {
  return isProcedureEntry(entry) && entryMethods[entry].length > 1;
}

/** 戻る先があるか。方法が一つの操作と効果の最初の問いでは「やめる」だけを出す。 */
export function canGoBack(form: MoveForm) {
  if (form.stage !== 'draft') return false;
  return form.draft.answers.length > 0 || canChooseMethod(form.entry)
    || form.entry === 'manual';
}

/** 解決したリンクの下に、まだ解決していないリンクが残っていれば、次のリンクの解決を始める。 */
export function continueResolution(context: DraftContext): MoveForm {
  const links = context.session.state.chain?.links ?? [];
  if (!links.some(row => row.status !== 'resolved')) return idleForm;
  return startEntry(context, 'resolution');
}
