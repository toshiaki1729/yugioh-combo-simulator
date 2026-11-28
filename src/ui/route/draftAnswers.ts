import type { DraftAnswer, DraftQuestion } from '../../moves';
import { manualScreenMessages } from './manualScreenMessages';
import { questionMessages } from './questionMessages';

/** 文字で答える問いの入力欄。手動処理の説明と、払う LP の量。 */
export interface DraftInputs {
  playerChoice: string;
  evidenceNote: string;
  /** 1 行に 1 つの不明点。 */
  remainingUnknowns: string;
  amount: string;
}

/** 入力欄の名前。label は手動処理を始める段の「効果の名前（任意）」。 */
export type InputField = keyof DraftInputs | 'label';

/** 何も入力していない状態。 */
export const emptyInputs: DraftInputs = {
  playerChoice: '', evidenceNote: '', remainingUnknowns: '', amount: '',
};

/** 答えを作るのに使う、入力欄の今の内容。 */
export interface AnswerInput {
  selection: readonly string[];
  searchText: string;
  inputs: DraftInputs;
}

type Built = { answer: DraftAnswer } | { problem: string };

function splitLines(text: string) {
  return text.split('\n').map(line => line.trim()).filter(Boolean);
}

function checkCount(question: DraftQuestion, count: number) {
  const { minimum, maximum } = question;
  if (count >= minimum && count <= maximum) return undefined;
  return questionMessages.countProblem(minimum, maximum);
}

// 空欄の確認は下書きが行い、その理由を出す。ここでは前後の空白だけを除く。
function buildNotes(question: DraftQuestion, input: AnswerInput): Built {
  const problem = checkCount(question, input.selection.length);
  if (problem) return { problem };
  const { playerChoice, evidenceNote, remainingUnknowns } = input.inputs;
  return { answer: { kind: 'notes', notes: { playerChoice: playerChoice.trim(),
    evidenceNote: evidenceNote.trim(), evidenceIds: input.selection,
    remainingUnknowns: splitLines(remainingUnknowns) } } };
}

function buildAmount({ minimum, maximum }: DraftQuestion, text: string): Built {
  const value = Number(text.trim());
  const isValid = text.trim() !== '' && Number.isInteger(value) && value >= minimum
    && value <= maximum;
  if (!isValid) return { problem: manualScreenMessages.amountProblem(minimum, maximum) };
  return { answer: { kind: 'amount', value } };
}

// 名前の行（デッキの名前・検索結果）を選んだときは、個体ではなくカード名で答える。
function buildSelection(question: DraftQuestion, input: AnswerInput): Built {
  const problem = checkCount(question, input.selection.length);
  if (problem) return { problem };
  const [id] = input.selection;
  const rows = [...question.candidates, ...question.search?.(input.searchText) ?? []];
  const named = input.selection.length === 1 ? rows.find(row => row.id === id && !row.card
    && row.konamiId !== undefined) : undefined;
  if (named) return { answer: { kind: 'name', konamiId: named.konamiId! } };
  return { answer: { kind: 'select', ids: input.selection } };
}

/** 問いの種類に合う形の答えを作る。数や選んだ個数が合わなければ、理由の文を返す。 */
export function buildDraftAnswer(question: DraftQuestion, input: AnswerInput): Built {
  if (question.kind === 'amount') return buildAmount(question, input.inputs.amount);
  if (question.kind === 'manualNotes') return buildNotes(question, input);
  return buildSelection(question, input);
}

/** 戻ったときに、その答えを選択と入力欄に戻す。 */
export function restoreAnswer(answer: DraftAnswer, inputs: DraftInputs) {
  switch (answer.kind) {
    case 'select': return { selection: answer.ids, inputs };
    case 'name': return { selection: [String(answer.konamiId)], inputs };
    case 'amount': return { selection: [], inputs: { ...inputs, amount: String(answer.value) } };
    case 'notes': {
      const { playerChoice, evidenceNote, evidenceIds = [], remainingUnknowns = [] }
        = answer.notes;
      return { selection: evidenceIds, inputs: { ...inputs, playerChoice, evidenceNote,
        remainingUnknowns: remainingUnknowns.join('\n') } };
    }
    case 'manual': return { selection: [], inputs };
  }
}
