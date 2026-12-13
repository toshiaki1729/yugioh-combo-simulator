import { adopt, announce } from './bookActions';
import type { BookWorkspace } from './bookWorkspace';
import { branchScreenMessages as words } from './branchScreenMessages';
import {
  commitOrderInBook, findSwapPosition, getDecisionKey, getMoveKey, moveTriggerInOrder,
  orderHeadingKey, startDecisionInBook, startOrderInBook,
} from './decisionForks';
import { idleForm } from './moveFormState';
import type { RouteWorkspace } from './routeWorkspace';

/** 自分の別の操作や、誘発効果の発動順で分岐する操作。actionIndex は開いている枝の操作の添字。 */
export type DecisionAction =
  | { type: 'decisionFork'; actionIndex: number }
  | { type: 'orderFork'; actionIndex: number }
  | { type: 'moveTrigger'; position: number; offset: -1 | 1 }
  | { type: 'commitOrder' }
  | { type: 'cancelOrder' };

// 別の操作は、元の操作の直前の盤面で、操作を選ぶボタンから入力する。
function handleDecision(route: RouteWorkspace, book: BookWorkspace, actionIndex: number) {
  const next = startDecisionInBook(book, actionIndex);
  if (!next.fork) return { ...route, book: next };
  return announce(route, { book: next, form: idleForm }, 'actions');
}

// 動かした誘発効果のボタンにフォーカスを残す。端に着いて同じ向きのボタンが消えたら、逆向きへ移す。
function handleMove(route: RouteWorkspace, book: BookWorkspace, position: number,
  offset: -1 | 1) {
  const moved = moveTriggerInOrder(book, position, offset);
  const staged = moved.workspace.order;
  const triggers = staged && book.decisions.get(staged.actionIndex)?.triggers;
  if (moved.position === undefined || !staged || !triggers) return route;
  const trigger = staged.order[moved.position];
  const canRepeat = findSwapPosition(triggers, staged.order, moved.position, offset) !== undefined;
  return announce(route, { book: moved.workspace,
    focusKey: getMoveKey(trigger, canRepeat ? offset : (-offset as -1 | 1)) }, 'element');
}

function handleCommit(route: RouteWorkspace, book: BookWorkspace) {
  const committed = commitOrderInBook(book);
  if (!committed.isCreated) return { ...route, book: committed.workspace };
  return announce(route, { ...adopt(committed.workspace), form: idleForm }, 'actions',
    words.branchCreated);
}

/** 自分の操作の選び直しと、誘発効果の発動順の並べ替え・確定・取りやめを振り分ける。 */
export function reduceDecisionAction(route: RouteWorkspace, action: DecisionAction):
  RouteWorkspace {
  const { book } = route;
  if (!book) return route;
  switch (action.type) {
    case 'decisionFork': return handleDecision(route, book, action.actionIndex);
    case 'orderFork':
      return announce(route, { book: startOrderInBook(book, action.actionIndex),
        form: idleForm, focusKey: orderHeadingKey }, 'element');
    case 'moveTrigger': return handleMove(route, book, action.position, action.offset);
    case 'commitOrder': return handleCommit(route, book);
    case 'cancelOrder': {
      const index = book.order?.actionIndex ?? 0;
      return announce(route, { book: { ...book, order: undefined },
        focusKey: getDecisionKey('order', index) }, 'element');
    }
  }
}
