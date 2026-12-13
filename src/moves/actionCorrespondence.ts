import { applyNode, collectCurrentNodes, collectEditScope, matchesRecord, refuseRecord,
  replayBeforeChoice, reviseNode, type Diagnostic, type ExecutableNode, type GameState,
  type HistoryNode, type InstanceId, type NodeId,
  type OccurrenceId, type ResponseWindow,
} from '../core';
import { readBookArchive } from './bookArchive';
import { matchesRecordedDraw } from '../core/route/drawCorrection';
import { matchDrawResults } from './drawCorrespondence';
import { getActionDefinitions } from './decisionAction';
import type { ActionEdit } from './actionEdit';
import type { BookRevision, RouteBook } from './routeBook';

// 分岐の仮定で初めて手札に加えた個体には、再入力のたびに別の ID が付く。
function identifyActionSource(node: ExecutableNode, source: InstanceId) {
  for (const [index, premise] of node.premises.entries()) {
    if (premise.kind !== 'introduce') continue;
    const position = premise.cards.findIndex(card => card.instanceId === source);
    const card = premise.cards[position];
    if (card?.identity.kind !== 'known' || card.location.zone !== 'hand') continue;
    const { cards, ...conditions } = premise;
    return { index, position, conditions, cards: cards.map(({ instanceId, ...facts }) => facts) };
  }
  return source;
}

function sameActionStep(before: ExecutableNode, after: ExecutableNode) {
  const a = before.lifecycle, b = after.lifecycle;
  if (before.actor !== after.actor || a.kind !== b.kind) return false;
  if (a.kind === 'activate' && b.kind === 'activate') {
    const source = identifyActionSource(before, a.link.source.instanceId);
    const nextSource = identifyActionSource(after, b.link.source.instanceId);
    const left = a.link.effect, right = b.link.effect;
    const same = left.kind && right.kind ? left.domain === right.domain
      && left.printedLabel === right.printedLabel && (left.domain !== 'spellTrap'
        || (right.domain === 'spellTrap' && left.activation === right.activation))
      : matchesRecord(left, right);
    return matchesRecord(source, nextSource) && same && a.link.number === b.link.number;
  }
  if (a.kind === 'procedure' && b.kind === 'procedure') {
    if (!matchesRecord(a.description, b.description)
      || !matchesRecord(getActionDefinitions(before), getActionDefinitions(after))) return false;
    // 誘発順を分けた召喚は、支払いを直しても同じ個体の同じ召喚に対応する。
    // 各枝の誘発元と効果が残るかは発動順を引き継ぐときに照合する。
    if (a.triggerOrder?.length) {
      const summons = (node: ExecutableNode) => node.clauses.flatMap(row =>
        row.operations.flatMap(op => op.kind === 'summon'
          ? [[op.card.instanceId, op.method]] : []));
      const original = summons(before);
      if (original.length) return matchesRecord(original, summons(after));
    }
    const identity = (node: ExecutableNode) => node.clauses.flatMap(row =>
      row.operations.filter(op => op.kind !== 'draw')
        .map(op => [row.clauseKey, op.kind, 'card' in op && op.card.instanceId,
        'method' in op && op.method, 'reason' in op && op.reason,
        'to' in op && 'face' in op.to && op.to.face]));
    return matchesRecord(identity(before), identity(after));
  }
  if (a.kind === 'pass' && b.kind === 'pass') return matchesRecord(a.window, b.window);
  if (a.kind === 'resolve' && b.kind === 'resolve') return a.linkId === b.linkId;
  return a.kind === 'closeChain' && b.kind === 'closeChain' && a.chainId === b.chainId;
}

/** 同じ個体の同じ登場に限り、後続の手が参照する場の識別子を移す。 */
function fieldEntries(node: ExecutableNode) {
  return node.clauses.flatMap(row => row.operations.flatMap(op =>
    (op.kind === 'move' || op.kind === 'summon') && 'occurrenceId' in op.to
      ? [{ instance: op.card.instanceId, occurrence: op.to.occurrenceId }] : []));
}

function matchOperationResults(before: ExecutableNode, after: ExecutableNode,
  boards: Parameters<typeof matchDrawResults>[2],
  instances: Map<string, InstanceId>, restrictions: Map<string, string>) {
  if (before.lifecycle.kind === 'activate' && after.lifecycle.kind === 'activate') {
    const old = before.lifecycle.link.source.instanceId;
    const next = after.lifecycle.link.source.instanceId;
    if (old !== next) instances.set(old, next);
  }
  for (const clause of before.clauses) {
    const other = after.clauses.find(row => row.clauseKey === clause.clauseKey
      && row.phase === clause.phase && matchesRecord(row.effect, clause.effect));
    if (!other) continue;
    clause.operations.forEach((op, i) => {
      const next = other.operations[i];
      if (op.kind === 'applyRestriction' && next?.kind === op.kind
        && matchesRecord(op.restriction.definition, next.restriction.definition)) {
        restrictions.set(op.restriction.id, next.restriction.id);
      }
      if (!('results' in op) || next?.kind !== op.kind || next.player !== op.player) return;
      if (op.kind === 'draw' && next.kind === 'draw') {
        if (!matchesRecordedDraw(op, next)) return;
      } else if (clause.operations.length !== other.operations.length) return;
      matchDrawResults(op.results, next.results, boards, instances);
    });
  }
}

/** 旧手順と再入力の手順を、配列の添字ではなく発動元・処理・応答先で対応づける。 */
export function matchActionSequence(edit: ActionEdit, records: readonly HistoryNode[],
  replacement: GameState) {
  const { book, session, target } = edit;
  const read = readBookArchive(book);
  if (!read.ok) return read;
  const nodes = new Map<NodeId, ExecutableNode>();
  const issues = new Map<NodeId, Diagnostic>();
  read.value.nodes.forEach(({ executable, historical }, i) => {
    const id = read.value.index.nodeIds[i];
    if (executable.ok) nodes.set(id, executable.value);
    else issues.set(id, executable.diagnostic);
    if (!historical.ok) issues.set(id, historical.diagnostic);
  });
  const branches = read.value.branches.flatMap(row =>
    row.ok && book.heads[row.value.id] === row.value.revision ? [row.value] : []);
  const current = collectCurrentNodes(nodes, branches);
  const readState = (id: NodeId) => replayBeforeChoice(read.value, id, session.catalog);
  const counterparts = new Map<NodeId, NodeId>();
  const sources = new Map<NodeId, NodeId>();
  const merged = new Map<NodeId, ExecutableNode>();
  const matches = new Map<NodeId, ExecutableNode>();
  const windows = new Map<string, ResponseWindow>();
  const occurrences = new Map<OccurrenceId, OccurrenceId>();
  const instances = new Map<string, InstanceId>(), restrictions = new Map<string, string>();
  const unavailable = new Set<NodeId>();
  const changed = edit.kind === 'replace' ? target : target.slice(0, 1);
  for (const id of target) {
    const issue = issues.get(id);
    if (issue) return { ok: false, diagnostic: issue } as const;
    if (!nodes.has(id)) return refuseRecord('missing-entry', ['actions'], id);
  }
  for (const id of changed) {
    const original = nodes.get(id)!;
    const related = collectEditScope(nodes, current, original, { kind: 'insertBefore',
      target: id, node: original }, session.catalog, readState);
    if (!related.ok) return related;
    related.value.sources.forEach((source, other) => sources.set(other, source));
    for (const other of related.value.updates.keys()) counterparts.set(other, id);
    if (edit.kind !== 'replace') continue;
    const candidates = records.filter(row => sameActionStep(original, row.executable));
    if (candidates.length !== 1 || changed.filter(key =>
      sameActionStep(nodes.get(key)!, candidates[0].executable)).length !== 1) continue;
    const next = candidates[0].executable;
    matches.set(id, next);
    const needsDrawEvidence = original.clauses.some(clause => clause.operations.some(op =>
      'results' in op && op.results.some(result => result.kind === 'unknown')));
    const oldPrefix = needsDrawEvidence ? readState(original.id) : undefined;
    const played = oldPrefix && applyNode(oldPrefix, original, session.catalog, 'replay');
    const boards = { prefix: oldPrefix ?? session.state,
      original: played?.ok ? played.value : undefined, replacement,
      retiredCandidates: played && !played.ok && played.diagnostic.code === 'unnamed-cards'
        ? played.diagnostic.unnamedCardIds : undefined };
    matchOperationResults(original, next, boards, instances, restrictions);
    if ('opens' in original.lifecycle && 'opens' in next.lifecycle) {
      windows.set(original.lifecycle.opens.id, next.lifecycle.opens);
    }
    const entries = fieldEntries(next);
    fieldEntries(original).forEach(({ instance, occurrence }, i) => {
      if (entries[i]?.instance === (instances.get(instance) ?? instance)) {
        occurrences.set(occurrence, entries[i].occurrence);
      }
    });
    const local = reviseNode(next, new Map([[next.id, id]]), original.parentId, undefined);
    const update = collectEditScope(nodes, current, original, { kind: 'replace', node: local },
      session.catalog, readState);
    if (!update.ok) related.value.updates.forEach((_, other) => unavailable.add(other));
    else update.value.updates.forEach((node, other) => {
      if (id !== other) merged.set(other, node);
    });
  }
  const value = { matches, windows, occurrences, counterparts, merged, unavailable, sources,
    issues, instances, restrictions };
  return { ok: true, value } as const;
}

/** 新しい操作に対応がある応答先と場の登場だけを後続の実行記録で参照し直す。 */
export function rebindActionReferences(node: ExecutableNode, mapping: Pick<ActionCorrespondence,
  'windows' | 'originalWindows' | 'occurrences' | 'restrictions' | 'instances'>,
  reissuesResults = false) {
  const windows = mapping.windows;
  const links = new Map<string, string>(), chains = new Map<string, string>();
  for (const [id, next] of windows) {
    const before = mapping.originalWindows.get(id);
    if (before?.kind === 'link' && next.kind === 'link') {
      links.set(before.linkId, next.linkId);
      chains.set(before.chainId, next.chainId);
    }
  }
  function instance(id: string) {
    const issued = mapping.instances.get(id);
    if (issued || !id.startsWith('instance:slot:')) return issued ?? id;
    // 不明なドローが作った残りの枠は、同じ結果に属する枠番号と衝突回避の末尾を保つ。
    for (const [old, fresh] of mapping.instances) {
      const prefix = `instance:slot:[${JSON.stringify(old)},`;
      if (id.startsWith(prefix)) {
        return `instance:slot:[${JSON.stringify(fresh)},${id.slice(prefix.length)}`;
      }
    }
    return id;
  }
  // 記録は JSON。自由記述・効果のキー・定義の版には識別子の置換を適用しない。
  return JSON.parse(JSON.stringify(node, (key, value) => {
    if (value == null) return value;
    if (key === 'window' || key === 'respondsTo') return windows.get(value.id) ?? value;
    if (key === 'linkId') return links.get(value) ?? value;
    if (key === 'chainId') return chains.get(value) ?? value;
    if (key === 'occurrenceId') return mapping.occurrences.get(value) ?? value;
    if (key === 'restrictionId') return mapping.restrictions.get(value) ?? value;
    if (key === 'instanceId' || key === 'material' || key === 'observedInstanceId'
      || (reissuesResults && key === 'resultId')) {
      return instance(value);
    }
    if (['cards', 'candidates', 'knownTop', 'knownBottom', 'unordered'].includes(key)
      && Array.isArray(value)) return value.map(id => typeof id === 'string' ? instance(id) : id);
    return value;
  })) as ExecutableNode;
}

/** 取り消された応答の機会は対応表に載らず、分岐元を推測しない。 */
export type ActionCorrespondence = Extract<ReturnType<typeof matchActionSequence>,
  { ok: true }>['value'] & { originalWindows: Map<string, ResponseWindow> };

/** 改訂する経路と選択元が読めることを確かめ、壊れた枝の一部だけを公開しない。 */
export function checkEditPath(book: RouteBook, revision: BookRevision,
  issues: ReadonlyMap<NodeId, Diagnostic>): Diagnostic | undefined {
  const path = revision.actions.flat();
  const needed = new Set(path);
  for (const id of needed) {
    const issue = issues.get(id);
    if (issue) return issue;
    const node = book.nodes[id]?.executable;
    if (!node) return refuseRecord('missing-entry', ['nodes'], id).diagnostic;
    if (node.choiceOrigin) needed.add(node.choiceOrigin.nodeId);
  }
  if (revision.branch.tip !== path.at(-1) || path.some((id, i) =>
    book.nodes[id].executable.parentId !== (path[i - 1] ?? null))) {
    return refuseRecord('node-id-mismatch', ['actions']).diagnostic;
  }
}

