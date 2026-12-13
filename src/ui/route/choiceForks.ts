import type { NodeId } from '../../core';
import {
  listBookChoices, startChoiceForkDraft, type BookChoicePoint, type BookEditor, type MoveDraft,
  type NameSearch,
} from '../../moves';
import type { BookWorkspace } from './bookWorkspace';
import { branchScreenMessages as messages } from './branchScreenMessages';

/** 「解決時に別の選択をする枝を作る」のボタンを見分けるキー。フォーカスを戻す先にも使う。 */
export function getChoiceKey(point: Pick<BookChoicePoint, 'nodeId' | 'clauseKey' | 'choiceKey'>) {
  return `choice:${point.nodeId}:${point.clauseKey}:${point.choiceKey}`;
}

/**
 * 開いている枝の手のうち、選択を記録した手ごとに選択を並べる。選択の時点まで再生できなかった手は
 * 出さない（分岐の材料が無いため）。
 */
export function listBranchChoices(editor: BookEditor, searchCards: NameSearch | undefined):
  ReadonlyMap<NodeId, readonly BookChoicePoint[]> {
  const choices = new Map<NodeId, readonly BookChoicePoint[]>();
  for (const { executable } of editor.session.nodes) {
    if (!executable.clauses.some(clause => clause.choices.length > 0)) continue;
    const listed = listBookChoices(editor, executable.id, searchCards);
    if (listed.ok && listed.value.length > 0) choices.set(executable.id, listed.value);
  }
  return choices;
}

/** 記録した選択の時点から、選び直す下書きを用意する。確定するまで正本は変えない。 */
export function startChoiceForkInBook(workspace: BookWorkspace, point: BookChoicePoint,
  searchCards: NameSearch | undefined): { workspace: BookWorkspace; draft?: MoveDraft } {
  const key = getChoiceKey(point);
  const started = startChoiceForkDraft(workspace.editor, point, searchCards);
  if (!started.ok) {
    const forkProblem = { key, reason: started.diagnostic.reason };
    return { workspace: { ...workspace, fork: undefined, forkProblem } };
  }
  const fork = { editor: started.value.editor, key,
    heading: messages.forkChoice(point.description) };
  return { workspace: { ...workspace, fork, forkProblem: undefined, undoProblem: '' },
    draft: started.value.draft };
}
