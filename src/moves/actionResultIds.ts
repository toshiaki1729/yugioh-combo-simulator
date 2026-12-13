import { applyNode, type HistoryNode, type InstanceId } from '../core';
import { rebindActionReferences } from './actionCorrespondence';
import type { RouteBook } from './routeBook';
import { createStepSequence, type RouteSession } from './routeSession';

function readIssuedResults(nodes: readonly HistoryNode[]) {
  return nodes.flatMap(({ executable }) => executable.clauses.flatMap(clause =>
    clause.operations.flatMap(op => 'results' in op
      ? op.results.flatMap(result => result.kind === 'unknown' ? [result.resultId] : []) : [])));
}

/** 旧版の結果 ID を入力に使っても、対応の確認前に後続の手から参照されないようにする。 */
export function reissueSubmittedResults(book: RouteBook, session: RouteSession,
  prefix: RouteSession, added: readonly HistoryNode[]) {
  const issued = readIssuedResults(added);
  if (!issued.length) return { ok: true, value: { session, added } } as const;
  const previous = new Set(readIssuedResults(Object.values(book.nodes)));
  const reused = issued.filter(id => previous.has(id));
  if (!reused.length) return { ok: true, value: { session, added } } as const;
  const reserved = new Set([...previous, ...issued]);
  const sequence = createStepSequence(session.counter);
  const instances = new Map<string, InstanceId>();
  for (const id of reused) {
    let next = sequence.nextId('instance');
    while (reserved.has(next)) next = sequence.nextId('instance');
    reserved.add(next);
    instances.set(id, next);
  }
  const mapping = { instances, windows: new Map(), originalWindows: new Map(),
    occurrences: new Map(), restrictions: new Map() };
  const revised: HistoryNode[] = [];
  let state = prefix.state;
  for (const row of added) {
    const node = rebindActionReferences(row.executable, mapping, true);
    const point = node.lifecycle;
    if (point.kind === 'activate' && point.link.effect.kind === 'playerDescribed') {
      point.link.effect.effectKey = point.link.source.instanceId;
    }
    const applied = applyNode(state, node, session.catalog, 'replay');
    if (!applied.ok) return applied;
    state = applied.value;
    revised.push({ executable: applied.executable, historical: row.historical });
  }
  return { ok: true, value: { added: revised, session: { ...session, state,
    nodes: [...prefix.nodes, ...revised], counter: sequence.counter } } } as const;
}
