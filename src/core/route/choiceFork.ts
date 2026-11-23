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
  return { parentId, phase, actor, premises, versions, timing, mode: node.processing.mode };
}

/** 選択より前の節の結果と、同じ節で先に決めた選択をそのまま引き継ぐ。 */
export function matchesChoicePrefix(original: ExecutableNode, alternative: ExecutableNode,
  point: ChoiceOrigin) {
  const before = locateChoice(original, point), after = locateChoice(alternative, point);
  if (!before || !after || before.index !== after.index || before.position !== after.position
    || before.clause.clauseKey !== after.clause.clauseKey
    || before.clause.phase !== after.clause.phase
    || before.choice.kind !== after.choice.kind) return false;
  return matchesRecord(readChoiceContext(original), readChoiceContext(alternative))
    && matchesRecord(before.clause.effect, after.clause.effect)
    && matchesRecord(original.clauses.slice(0, before.index),
      alternative.clauses.slice(0, after.index))
    && matchesRecord(before.clause.choices.slice(0, before.position),
      after.clause.choices.slice(0, after.position));
}
