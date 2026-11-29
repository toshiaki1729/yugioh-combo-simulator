import type { BranchId, DecodeResult, HistoryNode } from '../../core';
import {
  prepareActionEdit, startActionEdit, type ActionEdit, type ActionEditPreview, type RouteSession,
} from '../../moves';
import type { BookWorkspace } from './bookWorkspace';
import { listBranchNames } from './branchRows';
import { editScreenMessages as words, type EditKind } from './editScreenMessages';

/** 訂正・挿入の入力をしている間だけ持つ、訂正位置の盤面と説明。確定するまで正本は変えない。 */
export interface StagedEdit {
  readonly edit: ActionEdit;
  readonly kind: EditKind;
  /** 開いている枝の操作の添字（0 始まり）。 */
  readonly index: number;
  /** 入力を始めたボタンの data-focus-key。やめたら、そこへフォーカスを戻す。 */
  readonly key: string;
  /** 入力欄の上に出す、直す操作か、操作を入れる位置。 */
  readonly heading: string;
}

/** 訂正で直す枝と、直さずに残す枝の名前。確認と確定後の結果に出す。 */
export interface EditBranchNames {
  readonly revised: readonly string[];
  readonly retained: readonly string[];
  /** 開いている枝を直さずに残すときの説明。 */
  readonly openRetained?: string;
}

/** 「この操作を直す」「この前に操作を入れる」のボタンを見分けるキー。 */
export function getEditKey(kind: EditKind, index: number) {
  return `edit:${kind}:${index}`;
}

/** 確定した後に、フォーカスを移す結果の欄の data-focus-key。 */
export const editResultKey = 'edit-result';

function isAddedNode({ executable }: HistoryNode) {
  const { kind } = executable.lifecycle;
  return kind === 'pass' || kind === 'closeChain';
}

/** 操作の説明。アプリが足したパスやチェーンの終わりより、判定を持つ手の文を使う。 */
export function summarizeAction(session: RouteSession, index: number) {
  const ids = new Set(session.actions[index]?.nodeIds ?? []);
  const nodes = session.nodes.filter(node => ids.has(node.executable.id));
  const node = nodes.find(row => !isAddedNode(row)) ?? nodes[0];
  return node?.historical.summary.replace(/。$/u, '') ?? '';
}

/** 開いている枝の 1 つの操作を直すか、その前に操作を入れる入力を始める。 */
export function startEditInBook(workspace: BookWorkspace, index: number, kind: EditKind):
  BookWorkspace {
  const key = getEditKey(kind, index);
  const started = startActionEdit(workspace.editor, index, kind);
  const cleared = { ...workspace, fork: undefined, forkProblem: undefined, undoProblem: '',
    editResult: undefined };
  if (!started.ok) {
    return { ...cleared, edit: undefined,
      editProblem: { key, reason: started.diagnostic.reason } };
  }
  const summary = summarizeAction(workspace.editor.session, index);
  const heading = words.headings[kind](index + 1, summary);
  return { ...cleared, editProblem: undefined,
    edit: { edit: started.value, kind, index, key, heading } };
}

/** 訂正案の枝を、公開した後の正本での名前（同じ名前には番号を添える）で並べる。 */
export function nameEditBranches(preview: ActionEditPreview, openId: BranchId): EditBranchNames {
  const names = listBranchNames(preview.result);
  const nameOf = (row: { id: BranchId; name: string }) => names.get(row.id) ?? row.name;
  const open = preview.retained.find(row => row.id === openId);
  return { revised: preview.revised.map(nameOf), retained: preview.retained.map(nameOf),
    ...(open && { openRetained: words.openRetained(nameOf(open)) }) };
}

/**
 * 記録する前の一覧の名前。枝の一覧と照らし合わせられるよう、今の正本での名前（番号付き）で書き、
 * 直すと名前が変わる枝には直した後の名前を添える。
 */
export function namePreviewBranches(preview: ActionEditPreview, openId: BranchId):
  EditBranchNames {
  const current = listBranchNames(preview.base);
  const next = listBranchNames(preview.result);
  const nameOf = (row: { id: BranchId; name: string }) => current.get(row.id) ?? row.name;
  const revised = preview.revised.map(row => {
    const now = nameOf(row), after = next.get(row.id) ?? row.name;
    return now === after ? now : words.renamedByEdit(now, after);
  });
  const open = preview.retained.find(row => row.id === openId);
  return { revised, retained: preview.retained.map(nameOf),
    ...(open && { openRetained: words.openRetained(nameOf(open)) }) };
}

/** 入力し終えた下書きの手順から、確定前に直す枝を求める。止まったときは理由を返す。 */
export function previewEdit(staged: StagedEdit, session: RouteSession, openId: BranchId):
  DecodeResult<{ preview: ActionEditPreview; names: EditBranchNames }> {
  const prepared = prepareActionEdit(staged.edit, session);
  if (!prepared.ok) return prepared;
  return { ok: true, value: { preview: prepared.value,
    names: namePreviewBranches(prepared.value, openId) } };
}
