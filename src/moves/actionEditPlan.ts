import { branchKey, matchesRecord, reviseNode, type Branch, type DecodeResult,
  type HistoryNode, type NodeId } from '../core';
import { stripBookLanding } from './bookEditor';
import { refuseDamagedRoute, type BookBranchRef, type BookRevision, type RouteBook }
  from './routeBook';
import { checkEditPath, rebindActionReferences, type ActionCorrespondence }
  from './actionCorrespondence';
import type { ActionEdit, ActionEditPreview } from './actionEdit';
import { actionEditMessages } from './actionEditMessages';
import { commitPlayerAction, createStepSequence, type RouteSession } from './routeSession';
import { getDecisionName } from './bookFork';
import { buildWindowPass } from './bareProcedures';
import { checkForkAnchors, reviseFork, type GroupPlan } from './actionEditFork';
import { mapTriggerOrders, rebindTriggerSource } from './actionEditTriggers';

/** 分岐が操作の途中なら、実際に共有する最後の手順か、別の選択の直前までを差し替える。 */
function splitGroup(edit: ActionEdit, group: readonly NodeId[], added: NodeId[],
  mapping: ActionCorrespondence, orders: Set<NodeId>): GroupPlan | 'retain' | undefined {
  const { target } = edit;
  if (orders.has(group.at(-1)!)) {
    if (edit.kind === 'insertBefore') return { before: added, added: [], after: group };
    return { before: [], added: added.slice(0, -1), after: group.slice(-1) };
  }
  // 分岐先だけで操作を変えるとき、先行パスの一致だけで分岐元を直さない。
  const fork = edit.book.revisions[branchKey(edit.ref)].branch.fork;
  if (fork?.kind === 'decision' && target.includes(fork.nodeId) && !group.includes(fork.nodeId)) {
    return;
  }
  if (edit.kind === 'insertBefore') return { before: added, added: [], after: group };
  let i = 0;
  while (i < target.length && group[i] === target[i]) i++;
  if (i === target.length) return { before: [], added, after: group.slice(i) };
  if (i === group.length) {
    const match = mapping.matches.get(group[i - 1]);
    return match ? { before: [], added: added.slice(0, added.indexOf(match.id) + 1), after: [] }
      : 'retain';
  }
  const variant = group[i];
  if (mapping.counterparts.get(variant) !== target[i]) return i ? 'retain' : undefined;
  const match = mapping.matches.get(target[i]);
  if (!match || mapping.unavailable.has(variant)) return 'retain';
  if (!i && !mapping.merged.has(variant) && added[0] === match.id) return;
  return { before: [], added: added.slice(0, added.indexOf(match.id)), after: group.slice(i) };
}

function copySuffix(edit: ActionEdit, mapping: ActionCorrespondence,
  records: Map<NodeId, HistoryNode>, ids: Map<NodeId, NodeId>, next: ReturnType<
    typeof createStepSequence>, previous: Map<NodeId, NodeId>) {
  function copy(id: NodeId, parent: NodeId | null): NodeId {
    const copied = ids.get(id);
    if (copied) return copied;
    const record = edit.book.nodes[id];
    let source = mapping.merged.get(id) ?? rebindTriggerSource(record.executable, edit, mapping);
    const counterpart = mapping.sources.get(id);
    if (source.choiceOrigin && counterpart) {
      source = { ...source, choiceOrigin: { ...source.choiceOrigin, nodeId: counterpart } };
    }
    const origin = source.choiceOrigin?.nodeId;
    if (origin && !ids.has(origin) && edit.book.nodes[origin].executable.parentId !== parent) {
      copy(origin, parent);
    }
    const fresh = next.nextId('node');
    ids.set(id, fresh);
    previous.set(fresh, id);
    let node = rebindActionReferences(reviseNode(source, ids, parent, undefined), mapping);
    const point = node.lifecycle;
    if (point.kind === 'activate' && point.link.effect.kind === 'playerDescribed') {
      node = { ...node, lifecycle: { ...point, link: { ...point.link, effect: {
        ...point.link.effect, revision: fresh, effectKey: point.link.source.instanceId } } } };
    }
    // 自動で添えたパスは、挿入した操作の直後の機会を閉じる。応答する発動は移さない。
    const preceding = parent && records.get(parent)?.executable.lifecycle;
    if (node.lifecycle.kind === 'pass' && node.lifecycle.window.kind !== 'link'
      && preceding && 'opens' in preceding && preceding.opens.kind !== 'link') {
      node = { ...node, lifecycle: { kind: 'pass', window: preceding.opens } };
    }
    const { historical } = stripBookLanding(record);
    const finding = { ...historical.judgment.finding, nodeId: fresh };
    records.set(fresh, { executable: node, historical: { ...historical, nodeId: fresh,
      versions: node.versions, judgment: { ...historical.judgment, finding } } });
    return fresh;
  }
  return copy;
}

function rewriteActionGroups(book: RouteBook, old: BookRevision, index: number, plan: GroupPlan,
  copy: ReturnType<typeof copySuffix>, records: Map<NodeId, HistoryNode>, pass?: HistoryNode) {
  const actions = old.actions.slice(0, index);
  if (plan.before.length) actions.push(plan.before);
  let parent = plan.added.at(-1) ?? actions.at(-1)?.at(-1) ?? null;
  function append(group: NodeId[], suffix: readonly NodeId[]) {
    const point = book.nodes[suffix[0]]?.executable.lifecycle;
    const needsOpen = point?.kind === 'procedure' || (point?.kind === 'activate'
      && !point.respondsTo);
    if (needsOpen && pass && parent === pass.executable.parentId) {
      parent = pass.executable.id;
      group.push(parent);
      records.set(parent, pass);
    }
    for (const id of suffix) {
      parent = copy(id, parent);
      group.push(parent);
    }
    if (group.length) actions.push(group);
  }
  append([...plan.added], plan.after);
  for (const tail of old.actions.slice(index + 1)) append([], tail);
  return actions;
}

function reviseBranch(old: BookRevision, actions: BookRevision['actions'], revision: string,
  mapping: ActionCorrespondence, change: Extract<BookRevision['change'],
    { actionIndex: number }>): BookRevision {
  const { landing, landingFacts, pathConditions, ...rest } = old;
  const branch = { ...old.branch, revision, previousRevision: old.branch.revision,
    tip: actions.at(-1)!.at(-1)!, criticalWindows: old.branch.criticalWindows.flatMap(window => {
      if (change.kind === 'replace' && mapping.originalWindows.has(window)
        && !mapping.windows.has(window)) return [];
      return [mapping.windows.get(window)?.id ?? window];
    }) };
  if (landing && !branch.notes) branch.notes = { interruptionDetails: landing.interruptionDetails,
    unresolved: landing.unresolved.filter(note => !pathConditions?.includes(note)),
    ...(landing.stopReason !== undefined && { stopReason: landing.stopReason }) };
  if (branch.goal) branch.goal = { ...branch.goal, result: 'unassessed' };
  return { ...rest, branch, actions, change, baseActionCount: actions.length };
}

/** 全枝の新しい操作境界を作ってから親の版と選択元を結ぶ。旧版のノードは変更しない。 */
export function planActionEdit(edit: ActionEdit, added: readonly HistoryNode[],
  session: RouteSession, mapping: ActionCorrespondence) {
  const { book } = edit;
  const variants = mapTriggerOrders(edit, mapping);
  if (!variants.ok) return variants;
  const window = session.state.window;
  const passed = window && window.kind !== 'link' && commitPlayerAction(session,
    [() => buildWindowPass(session.state, window)]);
  const pass = passed && passed.ok ? passed.value : undefined;
  const next = createStepSequence(pass?.counter ?? session.counter);
  const ids = new Map([...mapping.matches].map(([id, node]) => [id, node.id]));
  const previous = new Map([...ids].map(([id, fresh]) => [fresh, id]));
  const records = new Map(added.map(row => [row.executable.id, stripBookLanding(row)]));
  const addedIds = [...records.keys()];
  const copy = copySuffix(edit, mapping, records, ids, next, previous);
  const revisions = new Map<Branch['id'], BookRevision>();
  const retained: BookBranchRef[] = [];
  for (const id of Object.keys(book.heads) as Branch['id'][]) {
    const ref = { id, revision: book.heads[id] };
    const old = book.revisions[branchKey(ref)];
    const index = old.actions.findIndex(group => group[0] === edit.target[0]
      || mapping.counterparts.has(group[0]) || variants.orders.has(group.at(-1)!));
    if (index < 0) continue;
    const groupPlan = splitGroup(edit, old.actions[index], addedIds, mapping, variants.orders);
    if (!groupPlan) continue;
    const plan = groupPlan === 'retain' ? groupPlan : checkForkAnchors(edit, old, groupPlan,
      mapping);
    const incomplete = id === edit.ref.id && plan !== 'retain'
      && !matchesRecord([...plan.before, ...plan.added], addedIds);
    if (plan === 'retain' || incomplete) {
      retained.push(ref);
      continue;
    }
    const issue = checkEditPath(book, old, mapping.issues);
    if (issue) return { ok: false, diagnostic: issue } as const;
    const actions = rewriteActionGroups(book, old, index, plan, copy, records, pass?.nodes.at(-1));
    revisions.set(id, reviseBranch(old, actions, next.nextId('revision'), mapping,
      { kind: edit.kind, actionIndex: index }));
  }
  for (const [id, match] of mapping.matches) {
    const original = book.nodes[id].executable;
    const origin = original.choiceOrigin;
    const executable = { ...match, revisionOf: original.revisionOf ?? id };
    if (origin) {
      const source = book.nodes[mapping.sources.get(id) ?? origin.nodeId].executable;
      const nodeId = source.parentId !== match.parentId || mapping.merged.has(source.id)
        ? copy(source.id, match.parentId) : ids.get(source.id) ?? source.id;
      executable.choiceOrigin = { ...origin, nodeId };
    }
    records.set(match.id, { ...records.get(match.id)!, executable });
  }
  const sharedOrders = new Set<NodeId>();
  if (edit.kind === 'replace') variants.orders.forEach(id => sharedOrders.add(ids.get(id)!));
  return finishPlan(edit, next.counter, records, previous, revisions, retained, ids, mapping,
    addedIds, sharedOrders);
}

function finishPlan(edit: ActionEdit, counter: bigint, records: Map<NodeId, HistoryNode>,
  previous: Map<NodeId, NodeId>, revisions: Map<Branch['id'], BookRevision>,
  retained: BookBranchRef[], ids: Map<NodeId, NodeId>,
  mapping: ActionCorrespondence, submitted: NodeId[], sharedOrders: Set<NodeId>): DecodeResult<{
    staged: RouteBook; revisions: BookRevision[]; retained: BookBranchRef[];
    records: Map<NodeId, HistoryNode>; previous: Map<NodeId, NodeId>; sharedOrders: Set<NodeId>;
  }> {
  const complete = [...revisions.values()].some(value =>
    value.actions.some(group => submitted.every((id, i) => group[i] === id)));
  if (!complete) return { ok: false, diagnostic: { code: 'edit-fork-lost',
    path: ['fork'], reason: actionEditMessages['edit-fork-lost'] } };
  const { book } = edit;
  const replacement = submitted.map(id => records.get(id)!);
  const heads = { ...book.heads }, saved = { ...book.revisions };
  for (const [id, value] of revisions) {
    const parent = value.parent && revisions.get(value.parent.id)?.branch;
    const fork = reviseFork(value.branch.fork, ids, mapping, edit, replacement);
    const origin = fork?.kind === 'decision' ? fork.originNodeId : fork?.nodeId;
    const followsParent = parent && ((fork?.kind !== 'decision'
      && parent.previousRevision === value.parent?.revision)
      || (origin && revisions.get(parent.id)!.actions.some(group => group.includes(origin))));
    const name = fork?.kind === 'decision' && records.has(fork.nodeId)
      && getDecisionName(edit.session, records.get(fork.nodeId)!, fork.decision);
    const updated = { ...value, branch: { ...value.branch, fork },
      ...(name && { derivedName: name }),
      ...(followsParent && {
        parent: { id: parent.id, revision: parent.revision } }) };
    saved[branchKey(value.branch)] = updated;
    revisions.set(id, updated);
    heads[id] = value.branch.revision;
  }
  const forkReviews = { ...book.forkReviews };
  for (const ref of retained) forkReviews[branchKey(ref)] = edit.ref;
  const nodes = { ...book.nodes, ...Object.fromEntries(records) };
  const evidence = new Map(edit.session.catalog.evidence.map(row => [row.id, row]));
  book.evidence.forEach(row => evidence.set(row.id, row));
  const staged = { ...book, heads, revisions: saved, nodes, counter: counter.toString(),
    saveRevision: (BigInt(book.saveRevision) + 1n).toString(), evidence: [...evidence.values()],
    forkReviews };
  return { ok: true, value: { staged, records, previous, revisions: [...revisions.values()],
    retained, sharedOrders } };
}

/** 確認した版に対してだけ、履歴・再確認状態・全枝の先端を同時に公開する。 */
export function publishActionEdit(book: RouteBook, preview: ActionEditPreview,
  createdAt = Date.now()): DecodeResult<RouteBook> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  if (preview.base !== book) return { ok: false, diagnostic: { code: 'edit-preview-stale',
    path: ['heads'], reason: actionEditMessages['edit-preview-stale'] } };
  const revisions = { ...preview.result.revisions };
  for (const ref of preview.revised) {
    const key = branchKey(ref);
    revisions[key] = { ...revisions[key], createdAt };
  }
  return { ok: true, value: { ...preview.result, revisions } };
}
