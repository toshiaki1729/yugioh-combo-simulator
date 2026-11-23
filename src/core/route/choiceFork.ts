import { matchesRecord } from '../decoding/recordEquality';
import type { ExecutableNode } from '../history/history';
import type { ChoiceOrigin } from './route';

/** 節を省略できた旧形式とも元の手順と選択を照合する。 */
export function refersToSameChoice(left: ChoiceOrigin, right: ChoiceOrigin) {
  return left.nodeId === right.nodeId && left.choiceKey === right.choiceKey
    && (left.clauseKey === undefined || right.clauseKey === undefined
      || left.clauseKey === right.clauseKey);
}

/** 同じキーが複数の節で使われるときは、節を特定できる記録だけを採用する。 */
export function locateChoice(node: ExecutableNode, point: ChoiceOrigin) {
  const matches = node.clauses.flatMap((clause, index) => {
    if (point.clauseKey !== undefined && clause.clauseKey !== point.clauseKey) return [];
    return clause.choices.flatMap((choice, position) => choice.choiceKey === point.choiceKey
      ? [{ index, position, clause, choice }] : []);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** 同じ選択名を別の手順で使っても、同じ親から分かれた選択だけを対応づける。 */
export function locateChoiceCounterparts(source: ExecutableNode, replacement: ExecutableNode,
  point: ChoiceOrigin) {
  if (source.id === replacement.id || source.parentId !== replacement.parentId) return;
  const before = locateChoice(source, point), after = locateChoice(replacement, point);
  if (before && after && before.index === after.index && before.position === after.position
    && before.clause.clauseKey === after.clause.clauseKey
    && before.clause.phase === after.clause.phase && before.choice.kind === after.choice.kind) {
    return { before, after };
  }
}

// 応答の機会と新たなリンクの ID は、選択を確定した後で枝ごとに発行する。
function readChoiceContext(node: ExecutableNode) {
  const { lifecycle, parentId, phase, actor, premises, versions } = node;
  let timing;
  if (lifecycle.kind === 'activate') {
    const { id, committedAt, ...link } = lifecycle.link;
    timing = { kind: lifecycle.kind, link, respondsTo: lifecycle.respondsTo };
  } else {
    timing = lifecycle.kind === 'procedure' ? lifecycle.kind : lifecycle;
  }
  return { parentId, phase, actor, premises, versions, timing };
}

/** 選択した値とその後の処理を除き、どの選択をする直前だったかを取り出す。 */
export function readChoicePrefix(node: ExecutableNode, point: ChoiceOrigin) {
  const match = locateChoice(node, point);
  if (!match) return;
  const { clause, choice, index, position } = match;
  return { context: readChoiceContext(node), clauses: node.clauses.slice(0, index),
    clauseKey: clause.clauseKey, phase: clause.phase, effect: clause.effect, kind: choice.kind,
    choices: clause.choices.slice(0, position) };
}

/** 選択より前の節の結果と、同じ節で先に決めた選択をそのまま引き継ぐ。 */
export function matchesChoicePrefix(original: ExecutableNode, alternative: ExecutableNode,
  point: ChoiceOrigin) {
  const before = readChoicePrefix(original, point);
  return original.id !== alternative.id && !!before
    && matchesRecord(before, readChoicePrefix(alternative, point));
}
