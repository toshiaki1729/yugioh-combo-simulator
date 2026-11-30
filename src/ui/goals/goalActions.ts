import type { BranchId, DecodeResult } from '../../core';
import {
  annotateBookBranch, editRouteGoals, readGoalRevision, saveRouteGoals, type BranchAnnotation,
  type GoalEdit, type RouteBook,
} from '../../moves';
import { adopt, announce, keepForm } from '../route/bookActions';
import { reopenCurrent, type BookWorkspace } from '../route/bookWorkspace';
import type { RouteWorkspace } from '../route/routeWorkspace';
import { goalScreenMessages as words } from './goalScreenMessages';

/** 目標と比較の欄、枝のメモから受け付ける操作。 */
export type GoalAction =
  | { type: 'editGoals'; edit: GoalEdit }
  | { type: 'renameTier'; index: number; name: string }
  | { type: 'annotate'; id: BranchId; annotation: BranchAnnotation }
  /** 妨害の内訳の欄に書いた文。記録するまで、枝ごとの書きかけとして残す。 */
  | { type: 'draftBreakdown'; id: BranchId; text: string };

/** 枝のメモの操作の後にフォーカスを移すボタンの data-focus-key。 */
export const noteKeys = {
  breakdown: 'note-breakdown', stop: 'note-stop', resume: 'note-resume', mark: 'note-mark',
};

/**
 * 目標はルートに属し、枝の手順や版を変えないため、開いている枝を再生し直さずに正本だけを差し替える。
 * 採番の位置は新しい正本に合わせ、目標の版と後の手順の ID が重ならないようにする。分岐と訂正の
 * 下書きは前の正本から作った仮の正本を持つため、捨てる（確定すると目標の変更が消えるため）。
 */
function replaceBookGoals(workspace: BookWorkspace, book: RouteBook, serial: number):
  BookWorkspace {
  const { editor } = workspace;
  const session = { ...editor.session, counter: BigInt(book.counter) };
  return { ...workspace, editor: { ...editor, book, session }, fork: undefined, edit: undefined,
    goalProblem: undefined, goalNotice: { text: words.goalsChanged, serial } };
}

function applyGoals(route: RouteWorkspace, book: BookWorkspace,
  result: DecodeResult<RouteBook>): RouteWorkspace {
  if (!result.ok) {
    return { ...route, book: { ...book, goalProblem: result.diagnostic.reason,
      goalNotice: undefined } };
  }
  if (result.value === book.editor.book) return route;
  // announce が serial を 1 つ進めるため、その値で読み上げを区別する。
  return announce(route, { ...adopt(replaceBookGoals(book, result.value, route.serial + 1)),
    form: keepForm(route, book) }, undefined);
}

// 段階の名前だけを変えた目標の全文を、新しい目標の版として記録する。空の名前にはしない。
function renameTier(book: RouteBook, index: number, name: string): DecodeResult<RouteBook> {
  const tiers = [...readGoalRevision(book.goals)?.tiers ?? []];
  const tier = tiers[index];
  const trimmed = name.trim();
  if (!tier || !trimmed || tier.name === trimmed) return { ok: true, value: book };
  tiers[index] = { ...tier, name: trimmed };
  return saveRouteGoals(book, tiers);
}

function describeNote(annotation: BranchAnnotation) {
  switch (annotation.kind) {
    case 'breakdown': return { notice: words.breakdownSaved, focusKey: noteKeys.breakdown };
    case 'stop': return { notice: words.stopSaved, focusKey: noteKeys.resume };
    case 'resume': return { notice: words.resumeSaved, focusKey: noteKeys.stop };
    case 'mark': return { notice: annotation.marked ? words.markSaved : words.unmarkSaved,
      focusKey: noteKeys.mark };
  }
}

// 注記は枝の新しい版になるため、開いている枝を新しい正本で開き直す。
function annotate(route: RouteWorkspace, book: BookWorkspace,
  { id, annotation }: Extract<GoalAction, { type: 'annotate' }>): RouteWorkspace {
  const result = annotateBookBranch(book.editor.book, id, annotation);
  if (!result.ok) return { ...route, book: { ...book, noteProblem: result.diagnostic.reason } };
  const { notice, focusKey } = describeNote(annotation);
  const noteDrafts = annotation.kind === 'breakdown' ? dropDraft(route, id) : route.noteDrafts;
  return announce(route, { ...adopt(reopenCurrent(book, result.value)),
    form: keepForm(route, book), focusKey, noteDrafts }, 'element', notice);
}

// 記録した枝の書きかけの内訳を消す。
function dropDraft(route: RouteWorkspace, id: BranchId) {
  const drafts = { ...route.noteDrafts };
  delete drafts[id];
  return drafts;
}

/** 始め直した展開（初手の作り直し・引き直し・「使わない」の切り替え）に、前の展開の今の目標を引き継ぐ。 */
export function carryRouteGoals(previous: RouteWorkspace | undefined,
  next: RouteWorkspace | undefined) {
  const tiers = previous?.book && readGoalRevision(previous.book.editor.book.goals)?.tiers;
  if (!next?.book || !tiers) return next;
  const saved = saveRouteGoals(next.book.editor.book, tiers);
  if (!saved.ok) return next;
  const book = replaceBookGoals(next.book, saved.value, next.serial);
  return { ...next, ...adopt({ ...book, goalNotice: undefined }) };
}

/** 目標の編集・段階の名前・枝の注記・書きかけの内訳を振り分ける。 */
export function reduceGoalAction(route: RouteWorkspace, action: GoalAction): RouteWorkspace {
  const { book } = route;
  if (!book) return route;
  switch (action.type) {
    case 'editGoals':
      return applyGoals(route, book, editRouteGoals(book.editor.book, action.edit));
    case 'renameTier':
      return applyGoals(route, book, renameTier(book.editor.book, action.index, action.name));
    case 'annotate': return annotate(route, book, action);
    case 'draftBreakdown':
      return { ...route, noteDrafts: { ...route.noteDrafts, [action.id]: action.text } };
  }
}
