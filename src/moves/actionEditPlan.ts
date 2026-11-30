import { branchKey, matchesRecord, reviseNode, type Branch, type DecodeResult,
  type ForkPoint, type HistoryNode, type NodeId } from '../core';
import { stripBookLanding } from './bookEditor';
import { type BookBranchRef, type BookRevision, type RouteBook } from './routeBook';
import { checkEditPath, rebindActionReferences, type ActionCorrespondence }
  from './actionCorrespondence';
import type { ActionEdit } from './actionEdit';
import { actionEditMessages } from './actionEditMessages';
import { commitPlayerAction, createStepSequence, type RouteSession } from './routeSession';
import { buildWindowPass } from './bareProcedures';

type GroupPlan = { before: NodeId[]; added: NodeId[]; after: readonly NodeId[] };

/** 分岐が操作の途中なら、実際に共有する最後の手順か、別の選択の直前までを差し替える。 */
function splitGroup(edit: ActionEdit, group: readonly NodeId[], added: NodeId[],
  mapping: ActionCorrespondence): GroupPlan | 'retain' | undefined {
  const { target } = edit;
  if (group[0] !== target[0] && !mapping.counterparts.has(group[0])) return;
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

function reviseFork(point: ForkPoint | null, ids: Map<NodeId, NodeId>,
  mapping: ActionCorrespondence): ForkPoint | null {
  if (!point) return null;
  const source = point.kind === 'choice' && point.alternativeNodeId
    ? mapping.sources.get(point.alternativeNodeId) ?? point.nodeId : point.nodeId;
  const nodeId = ids.get(source) ?? source;
  if (point.kind === 'window') return { ...point, nodeId,
    windowId: mapping.windows.get(point.windowId)?.id ?? point.windowId };
  const alternative = point.alternativeNodeId;
  return { ...point, nodeId, ...(alternative && {
    alternativeNodeId: ids.get(alternative) ?? alternative }) };
}

function checkForkAnchors(edit: ActionEdit, value: BookRevision, group: GroupPlan,
  mapping: ActionCorrespondence): GroupPlan | 'retain' {
  if (edit.kind === 'insertBefore') return group;
  const path = new Set(value.actions.flat());
  let ancestor: BookRevision | undefined = value;
  while (ancestor) {
    const fork: ForkPoint | null = ancestor.branch.fork;
    ancestor = ancestor.parent ? edit.book.revisions[branchKey(ancestor.parent)] : undefined;
    if (!fork) continue;
    const local = fork.kind === 'choice' ? fork.alternativeNodeId ?? fork.nodeId : fork.nodeId;
    if (!path.has(local)) continue;
    const origin = edit.target.includes(local) ? local : fork.nodeId;
    if (!edit.target.includes(origin)) continue;
    const match = mapping.matches.get(origin);
    if (!match) return 'retain';
    if (fork.kind === 'choice') {
      if (!match.clauses.some(row => (!fork.clauseKey || row.clauseKey === fork.clauseKey)
        && row.choices.some(choice => choice.choiceKey === fork.choiceKey))) return 'retain';
    } else {
      const end = group.added.indexOf(match.id);
      if (end < 0 || !mapping.windows.has(fork.windowId)) return 'retain';
      group = { ...group, added: group.added.slice(0, end + 1) };
    }
  }
  return group;
}

function copySuffix(edit: ActionEdit, mapping: ActionCorrespondence,
  records: Map<NodeId, HistoryNode>, ids: Map<NodeId, NodeId>, next: ReturnType<
    typeof createStepSequence>, previous: Map<NodeId, NodeId>) {
  function copy(id: NodeId, parent: NodeId | null): NodeId {
    const copied = ids.get(id);
    if (copied) return copied;
    const record = edit.book.nodes[id];
    let source = mapping.merged.get(id) ?? record.executable;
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
      || mapping.counterparts.has(group[0]));
    if (index < 0) continue;
    const groupPlan = splitGroup(edit, old.actions[index], addedIds, mapping);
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
  return finishPlan(edit, next.counter, records, previous, revisions, retained, ids, mapping,
    addedIds);
}

function finishPlan(edit: ActionEdit, counter: bigint, records: Map<NodeId, HistoryNode>,
  previous: Map<NodeId, NodeId>, revisions: Map<Branch['id'], BookRevision>,
  retained: BookBranchRef[], ids: Map<NodeId, NodeId>,
  mapping: ActionCorrespondence, submitted: NodeId[]): DecodeResult<{
    staged: RouteBook; revisions: BookRevision[]; retained: BookBranchRef[];
    records: Map<NodeId, HistoryNode>; previous: Map<NodeId, NodeId>;
  }> {
  const complete = [...revisions.values()].some(value =>
    value.actions.some(group => submitted.every((id, i) => group[i] === id)));
  if (!complete) return { ok: false, diagnostic: { code: 'edit-fork-lost',
    path: ['fork'], reason: actionEditMessages['edit-fork-lost'] } };
  const { book } = edit;
  const heads = { ...book.heads }, saved = { ...book.revisions };
  for (const [id, value] of revisions) {
    const parent = value.parent && revisions.get(value.parent.id)?.branch;
    const fork = reviseFork(value.branch.fork, ids, mapping);
    const followsParent = parent && (parent.previousRevision === value.parent?.revision
      || (fork && revisions.get(parent.id)!.actions.some(group => group.includes(fork.nodeId))));
    const updated = { ...value, branch: { ...value.branch, fork },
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
    retained } };
}

