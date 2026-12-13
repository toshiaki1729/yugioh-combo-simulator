import {
  forkTriggerOrder, getBoardCardName, listBookDecisions, startDecisionFork, type BookEditor,
  type DecisionFork, type RouteSession,
} from '../../moves';
import { summarizeAction } from './actionEditWorkspace';
import { branchScreenMessages as words } from './branchScreenMessages';
import { createBookWorkspace, type BookWorkspace } from './bookWorkspace';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 自分の操作か誘発効果の発動順を選び直せる操作。actionIndex は開いている枝の操作の添字。 */
export type BookDecision = ReturnType<typeof listBookDecisions>[number];

/** 発動順を選び直している誘発効果の並び。order は元の並びの添字を、新しい発動順に並べたもの。 */
export interface StagedOrder {
  readonly actionIndex: number;
  readonly order: readonly number[];
  /** 分岐を作れなかった理由。 */
  readonly problem: string;
}

/** 「自分が別の操作をする枝を作る」「誘発効果の発動順を変えた枝を作る」のボタンを見分けるキー。 */
export function getDecisionKey(kind: 'action' | 'order', actionIndex: number) {
  return `decision:${kind}:${actionIndex}`;
}

/** 開いている枝の操作のうち、選び直して分岐できる操作を、操作の添字で引けるようにする。 */
export function listDecisions(editor: BookEditor): ReadonlyMap<number, BookDecision> {
  return new Map(listBookDecisions(editor).map(row => [row.actionIndex, row]));
}

/** 誘発効果の名前（カード名と、印刷された番号）。発動順の欄とチェーンの見通しに使う。 */
export function nameTrigger(session: Pick<RouteSession, 'catalog' | 'getCard'>,
  trigger: NonNullable<BookDecision['triggers']>[number]) {
  const { konamiId, printedLabel } = trigger.effect;
  return messages.effectOf(getBoardCardName(session, { kind: 'known', konamiId }), printedLabel);
}

/**
 * 元の操作の直前の盤面から、別の操作を入力する仮の分岐を用意する。確定するまで正本は変えない。
 * 入力欄は、その盤面で操作を選ぶボタンから始める。
 */
export function startDecisionInBook(workspace: BookWorkspace, actionIndex: number):
  BookWorkspace {
  const key = getDecisionKey('action', actionIndex);
  const cleared = { ...workspace, edit: undefined, editResult: undefined, order: undefined,
    undoProblem: '' };
  const started = startDecisionFork(workspace.editor, actionIndex);
  if (!started.ok) {
    return { ...cleared, fork: undefined, forkProblem: { key, reason: started.diagnostic.reason } };
  }
  const decision: DecisionFork = started.value;
  const summary = summarizeAction(workspace.editor.session, actionIndex);
  const fork = { editor: { ...workspace.editor, session: decision.session }, decision, key,
    heading: words.decisionPoint(actionIndex + 1, summary) };
  return { ...cleared, fork, forkProblem: undefined };
}

/** 発動順の欄を、記録した順で開く。 */
export function startOrderInBook(workspace: BookWorkspace, actionIndex: number): BookWorkspace {
  const triggers = workspace.decisions.get(actionIndex)?.triggers ?? [];
  return { ...workspace, fork: undefined, forkProblem: undefined, edit: undefined,
    order: { actionIndex, order: triggers.map(trigger => trigger.index), problem: '' } };
}

/** 発動順の欄の「前へ」「後へ」のボタンを見分けるキー。trigger は元の並びの添字。 */
export function getMoveKey(trigger: number, offset: -1 | 1) {
  return `order:${trigger}:${offset}`;
}

/** 発動順の欄の見出しのキー。欄を開いたら、ここへフォーカスを移す。 */
export const orderHeadingKey = 'order-heading';

/**
 * position の自分の誘発効果と入れ替える、前（-1）か後（1）の自分の誘発効果の位置。相手の誘発効果の
 * 位置は動かさない（選び直せるのは自分の発動順だけのため）。無ければ undefined。
 */
export function findSwapPosition(triggers: readonly { isOwn: boolean }[],
  order: readonly number[], position: number, offset: -1 | 1) {
  const isOwnAt = (at: number) => triggers[order[at]]?.isOwn === true;
  if (!isOwnAt(position)) return undefined;
  for (let other = position + offset; other >= 0 && other < order.length; other += offset) {
    if (isOwnAt(other)) return other;
  }
}

/** position の自分の誘発効果を、前か後の自分の誘発効果と入れ替える。入れ替え先の位置も返す。 */
export function moveTriggerInOrder(workspace: BookWorkspace, position: number, offset: -1 | 1):
  { workspace: BookWorkspace; position?: number } {
  const staged = workspace.order;
  const triggers = staged && workspace.decisions.get(staged.actionIndex)?.triggers;
  const other = triggers && findSwapPosition(triggers, staged.order, position, offset);
  if (!staged || other === undefined) return { workspace };
  const order = [...staged.order];
  [order[position], order[other]] = [order[other], order[position]];
  return { workspace: { ...workspace, order: { ...staged, order, problem: '' } },
    position: other };
}

/** 選んだ発動順で、元の支払いと結果を保った枝を作り、その枝を開く。作れなければ理由を残す。 */
export function commitOrderInBook(workspace: BookWorkspace):
  { workspace: BookWorkspace; isCreated: boolean } {
  const staged = workspace.order;
  if (!staged) return { workspace, isCreated: false };
  const forked = forkTriggerOrder(workspace.editor, staged.actionIndex, staged.order);
  if (!forked.ok) {
    return { workspace: { ...workspace, order: { ...staged, problem: forked.diagnostic.reason } },
      isCreated: false };
  }
  return { workspace: createBookWorkspace(forked.value, workspace.sources), isCreated: true };
}
