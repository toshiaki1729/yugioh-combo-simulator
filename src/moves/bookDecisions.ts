import { matchesRecord, refuseRecord, reviseNode, type DecodeResult,
  type ExecutableNode, type ForkPoint, type GameState, type HistoryNode, type OrderedTrigger,
} from '../core';
import { startActionEdit, type ActionEdit } from './actionEdit';
import { getDecisionName, storeBookFork } from './bookFork';
import { replayBookRevision } from './bookEditor';
import { getTriggerPermutation, matchesDecisionAction } from './decisionAction';
import { forkMessages } from './forkMessages';
import { commitMoveDraft, readMoveDraft, startMoveDraft } from './moveDraft';
import type { MoveDraft, NameSearch } from './draftTypes';
import { INITIAL_BRANCH_REVISION, refuseDamagedRoute, type BookEditor } from './routeBook';
import { startActionRecording, type RouteSession } from './routeSession';

type DecisionPoint = Extract<ForkPoint, { kind: 'decision' }>;

/** 元の操作の直前の盤面。分岐を確定するまで正本は変えない。 */
export type DecisionFork = Pick<ActionEdit, 'book' | 'ref' | 'target' | 'session'>;

function refuseDecision(code: keyof typeof forkMessages.decisionProblems) {
  return { ok: false as const, diagnostic: { code, path: ['actions'],
    reason: forkMessages.decisionProblems[code] } };
}

function isAuthorAction({ actor, lifecycle, clauses, processing }: ExecutableNode,
  session: RouteSession, before: GameState) {
  if (actor !== 'self') return false;
  if (lifecycle.kind === 'procedure') return true;
  if (lifecycle.kind !== 'activate' && lifecycle.kind !== 'resolve') return false;
  if (lifecycle.kind === 'activate' && !before.pendingTriggers.length) return true;
  if (processing.mode === 'manual' || clauses.some(clause => clause.choices.length)) return true;
  // 配置や表示形式など、choices に残らない入力の有無は通常フォームに従う。
  const kind = lifecycle.kind === 'activate' ? 'activation' : 'resolution';
  const first = readMoveDraft({ ...session, state: before }, startMoveDraft({ kind }));
  return first.kind === 'question' && first.question.kind !== 'triggerOrder';
}

function isOwnTrigger({ source: { location } }: OrderedTrigger) {
  if ('controller' in location) return location.controller === 'self';
  return 'player' in location && location.player === 'self';
}

function readDecision(editor: BookEditor, actionIndex: number) {
  const action = editor.session.actions[actionIndex];
  if (!action || action.nodeIds.some(id => !editor.book.nodes[id])) return;
  const nodes = action.nodeIds.map(id => editor.book.nodes[id].executable);
  const actionNode = nodes.find(node => isAuthorAction(node, editor.session, action.before));
  const tip = nodes.at(-1)!;
  const order = 'triggerOrder' in tip.lifecycle ? tip.lifecycle.triggerOrder : undefined;
  const canOrder = order && order.filter(isOwnTrigger).length > 1;
  if (!actionNode && !canOrder) return;
  return { actionIndex, actionNode, tip, order: canOrder ? order : undefined };
}

/** 操作番号は 0 始まり。誘発効果は記録した順に返し、相手の選択は動かさない。 */
export function listBookDecisions(editor: BookEditor) {
  return editor.session.actions.flatMap((_, index) => {
    const point = readDecision(editor, index);
    if (!point) return [];
    const triggers = point.order?.map((trigger, index) => ({
      index, ...trigger, isOwn: isOwnTrigger(trigger),
    }));
    return [{ actionIndex: index, canChangeAction: !!point.actionNode, triggers }];
  });
}

/** 自分の操作を選び直す。通常の下書きに、先行パスも含めた操作の直前の盤面を渡す。 */
export function startDecisionFork(editor: BookEditor, actionIndex: number):
  DecodeResult<DecisionFork> {
  const refusal = refuseDamagedRoute(editor.book);
  if (refusal) return refusal;
  if (!readDecision(editor, actionIndex)?.actionNode) return refuseDecision('decision-unavailable');
  return startActionEdit(editor, actionIndex, 'replace');
}

function isCompleteAction(before: GameState, { lifecycle }: ExecutableNode,
  records: readonly HistoryNode[]) {
  const responds = lifecycle.kind === 'activate' && lifecycle.respondsTo;
  const closes = lifecycle.kind === 'resolve' && before.chain?.links.every(row =>
    row.status === 'resolved' || row.link.id === lifecycle.linkId);
  const expected = [lifecycle.kind];
  if (before.window && !responds) expected.unshift('pass');
  if (closes) expected.push('closeChain');
  return matchesRecord(expected, records.map(row => row.executable.lifecycle.kind));
}

function publishDecision(fork: DecisionFork, point: DecisionPoint, records: readonly HistoryNode[],
  session: RouteSession): DecodeResult<BookEditor> {
  const { book, ref, session: prefix } = fork;
  const counter = session.counter + 1n;
  const id = `branch:move-${counter}` as const;
  const added = records.map(row => row.executable.id);
  const actions = [...prefix.actions.map(action => action.nodeIds), added];
  const branch = { id, revision: INITIAL_BRANCH_REVISION, context: book.deck.context,
    openingId: book.opening.id, tip: added.at(-1)!, fork: point, criticalWindows: [], memo: [] };
  const decision = records.find(row => row.executable.id === point.nodeId)!;
  const derivedName = getDecisionName(session, decision, point.decision);
  return storeBookFork({ ...book, evidence: session.catalog.evidence },
    { branch, actions, parent: ref, derivedName }, records, counter,
    session.catalog, session.getCard);
}

/** 新しく入力した一操作が元の操作と異なる場合だけ、再生できる枝を返す。 */
export function commitDecisionFork(fork: DecisionFork, session: RouteSession):
  DecodeResult<BookEditor> {
  const { book, target, session: prefix } = fork;
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const action = session.actions.at(-1);
  const records = session.nodes.slice(prefix.nodes.length);
  const ids = records.map(row => row.executable.id);
  if (session.actions.length !== prefix.actions.length + 1 || action?.before !== prefix.state
    || !matchesRecord(action.nodeIds, ids) || ids.some(id => book.nodes[id])) {
    return refuseRecord('node-id-mismatch', ['actions']);
  }
  const input = (node: ExecutableNode) => isAuthorAction(node, prefix, prefix.state);
  const origin = target.map(id => book.nodes[id].executable).find(input);
  const chosen = records.find(row => input(row.executable))?.executable;
  if (!origin || !chosen || !isCompleteAction(prefix.state, chosen, records)) {
    return refuseDecision('decision-unavailable');
  }
  if (matchesDecisionAction(origin, chosen)) {
    const tip = book.nodes[target.at(-1)!].executable;
    const next = records.at(-1)!.executable.lifecycle;
    if (!('triggerOrder' in tip.lifecycle) || !tip.lifecycle.triggerOrder
      || !('triggerOrder' in next) || !next.triggerOrder) {
      return refuseDecision('decision-unchanged');
    }
    const order = getTriggerPermutation(tip.lifecycle.triggerOrder, next.triggerOrder);
    if (!order) return refuseDecision('decision-order-invalid');
    return reorderTriggers(fork, tip, tip.lifecycle.triggerOrder, order);
  }
  const point = { kind: 'decision', decision: 'action', originNodeId: origin.id,
    nodeId: chosen.id } as const;
  return publishDecision(fork, point, records, session);
}

/** 通常の下書きの質問と拒否を保ち、確定した場合だけ分岐先の編集状態を返す。 */
export function commitDecisionForkDraft(fork: DecisionFork, draft: MoveDraft,
  searchCards?: NameSearch) {
  const refusal = refuseDamagedRoute(fork.book);
  if (refusal) return { kind: 'refusal' as const, diagnostic: refusal.diagnostic,
    draft, preview: { state: fork.session.state, operations: [] } };
  const result = commitMoveDraft(fork.session, draft, searchCards);
  if (result.kind !== 'complete') return result;
  const next = commitDecisionFork(fork, result.session);
  if (!next.ok) return { kind: 'refusal' as const, diagnostic: next.diagnostic,
    draft, preview: result.preview };
  return { ...result, editor: next.value, session: next.value.session };
}

/** 元の操作の支払いと結果を保ち、同時に発動する効果の順番だけを選び直す。 */
export function forkTriggerOrder(editor: BookEditor, actionIndex: number,
  order: readonly number[]): DecodeResult<BookEditor> {
  const refusal = refuseDamagedRoute(editor.book);
  if (refusal) return refusal;
  const decision = readDecision(editor, actionIndex);
  if (!decision?.order) return refuseDecision('decision-unavailable');
  const start = startActionEdit(editor, actionIndex, 'replace');
  if (!start.ok) return start;
  return reorderTriggers(start.value, decision.tip, decision.order, order);
}

function reorderTriggers(fork: DecisionFork, tip: ExecutableNode,
  original: readonly OrderedTrigger[], order: readonly number[]): DecodeResult<BookEditor> {
  if (order.length !== original.length || new Set(order).size !== order.length
    || order.some((index, i) => !Number.isInteger(index) || !original[index]
      || (i !== index && !isOwnTrigger(original[index])))) {
    return refuseDecision('decision-order-invalid');
  }
  if (order.every((index, i) => index === i)) return refuseDecision('decision-unchanged');
  const { book, ref, target, session } = fork;
  const before = replayBookRevision(book, ref, session.catalog, session.getCard, undefined, tip.id);
  if (!before.ok) return before;
  const recording = startActionRecording(before.value);
  const { id, nextId } = recording.nextStep();
  const revised = reviseNode(tip, new Map([[tip.id, id]]), tip.parentId, undefined);
  const { lifecycle, versions, revisionOf, ...fields } = revised;
  if (lifecycle.kind !== 'procedure' && lifecycle.kind !== 'closeChain') {
    return refuseDecision('decision-unavailable');
  }
  const triggerOrder = order.map(index => original[index]);
  const historical = book.nodes[tip.id].historical;
  const changed = { ...lifecycle, triggerOrder };
  changed.opens = { ...lifecycle.opens, id: nextId('window') };
  const failure = recording.record(id, { ...fields, definitions: versions.definitions,
    lifecycle: changed,
    summary: historical.summary, checked: historical.judgment.finding.reason });
  if (failure) return failure;
  const ordered = recording.finish();
  const records = [...target.slice(0, -1).map(key => book.nodes[key]), ordered.nodes.at(-1)!];
  const point = { kind: 'decision', decision: 'triggerOrder',
    nodeId: id, originNodeId: tip.id } as const;
  return publishDecision(fork, point, records, ordered);
}
