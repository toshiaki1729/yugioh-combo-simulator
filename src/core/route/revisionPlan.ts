import { readArchive } from '../archive/readArchive';
import { replayBeforeChoice } from './recoverChoiceOrigins';
import type { RouteArchive } from '../archive/archive';
import { branchKey } from '../archive/decodeIndex';
import { collectRouteNodes } from '../archive/createRouteArchive';
import { fail } from '../decoding/messages';
import type { ExecutableNode } from '../history/history';
import type { NodeId } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import type { Branch, ForkPoint } from './route';
import { failRoute } from './routeMessages';
import { restoreBranchNotes } from './readBranchPath';
import { collectCurrentNodes, collectEditScope } from './revisionScope';
import { getWindowRename, reviseLifecycle } from './revisionWindow';
import { getLandingViewer } from './archivedLanding';

type WindowRename = ReturnType<typeof getWindowRename>;

/** 訂正は元の手順と同じ ID、途中挿入は指定した手順の直前で新しい ID を使う。 */
export type StepCorrection =
  | { kind: 'replace'; node: ExecutableNode }
  | { kind: 'insertBefore'; target: NodeId; node: ExecutableNode };

type RevisionReferences = { ids: Map<NodeId, NodeId>; sources: ReadonlyMap<NodeId, NodeId> };

function reviseFork(fork: ForkPoint | null, { ids, sources }: RevisionReferences,
  rename: WindowRename): ForkPoint | null {
  if (!fork) return null;
  const source = fork.kind === 'choice' && fork.alternativeNodeId && ids.has(fork.alternativeNodeId)
    ? sources.get(fork.alternativeNodeId) ?? fork.nodeId : fork.nodeId;
  const nodeId = ids.get(source) ?? source;
  if (fork.kind === 'window' && rename?.opener === fork.nodeId
    && fork.windowId === rename.before.id) {
    return { ...fork, nodeId, windowId: rename.id };
  }
  if (fork.kind !== 'choice' || !fork.alternativeNodeId) return { ...fork, nodeId };
  return { ...fork, nodeId, alternativeNodeId: ids.get(fork.alternativeNodeId)
    ?? fork.alternativeNodeId };
}

/** 現行の枝と選択の照合元から必要な子孫を集める。旧版だけが使う手順は再確認しない。 */
export function planRevision(archive: RouteArchive, edit: StepCorrection, revision: string,
  catalog: Catalog) {
  const collected = collectRouteNodes(archive.nodes, archive.branches);
  if (!collected.ok) return collected;
  const nodes = new Map([...collected.value].map(([id, record]) => [id, record.executable]));
  const target = edit.kind === 'replace' ? edit.node.id : edit.target;
  const original = nodes.get(target);
  if (!original) return fail('missing-entry', ['edit', 'target'], target);
  const superseded = new Set(archive.branches.flatMap(({ id, previousRevision }) =>
    previousRevision === undefined ? [] : [branchKey({ id, revision: previousRevision })]));
  const branches = archive.branches.filter(branch => !superseded.has(branchKey(branch)));
  const current = collectCurrentNodes(nodes, branches);
  if (!current.needed.has(target)) {
    return failRoute('edit-target-unused', ['edit', 'target'], target);
  }
  if (edit.node.parentId !== original.parentId) {
    return failRoute('edit-parent-mismatch', ['edit', 'node', 'parentId'], edit.node.id);
  }
  const occupied = new Set(nodes.keys());
  if (edit.kind === 'insertBefore' && occupied.has(edit.node.id)) {
    return fail('duplicate-id', ['edit', 'node', 'id'], edit.node.id);
  }
  occupied.add(edit.node.id);
  let read: ReturnType<typeof readArchive>;
  const scope = collectEditScope(nodes, current, original, edit, catalog, id => {
    read ??= readArchive(archive);
    return read.ok ? replayBeforeChoice(read.value, id, catalog) : undefined;
  });
  if (!scope.ok) return scope;
  const { updates, subtree, sources } = scope.value;
  const affected = branches.filter(branch => subtree.has(branch.tip));
  if (!affected.length) return failRoute('edit-target-unused', ['edit', 'target'], target);
  const needed = new Set([...affected.map(branch => branch.tip), target]);
  const ordered = [...subtree].map(id => {
    const node = updates.get(id) ?? nodes.get(id)!;
    const source = sources.get(id);
    if (!source || !node.choiceOrigin) return node;
    return { ...node, choiceOrigin: { ...node.choiceOrigin, nodeId: source } };
  });
  const ids = allocateRevisionIds(ordered, needed, occupied, revision);
  const rename = edit.kind === 'replace' ? getWindowRename(original, edit.node) : undefined;
  const revisions = reviseBranches(archive, affected, { ids, sources }, revision, rename);
  if (!revisions.ok) return revisions;
  const value = { roots: new Set(updates.keys()), ordered: ordered.filter(node => ids.has(node.id)),
    ids, affected,
    branches: revisions.value, rename };
  return { ok: true, value } as const;
}

function allocateRevisionIds(ordered: ExecutableNode[], needed: Set<NodeId>,
  occupied: Set<NodeId>, revision: string) {
  const subtree = new Map(ordered.map(node => [node.id, node]));
  const ids = new Map<NodeId, NodeId>();
  for (const id of needed) {
    const node = subtree.get(id)!;
    for (const ref of [node.parentId, node.choiceOrigin?.nodeId]) {
      if (ref && subtree.has(ref)) needed.add(ref);
    }
    let next: NodeId = `${id}@${revision}`;
    while (occupied.has(next)) next += '@';
    occupied.add(next);
    ids.set(id, next);
  }
  return ids;
}

function reviseBranches(archive: RouteArchive, affected: readonly Branch[],
  refs: RevisionReferences, revision: string, rename: WindowRename) {
  const keys = new Set(archive.branches.map(branchKey));
  const revisedIds = new Set<Branch['id']>();
  const branches: Branch[] = [];
  for (const branch of affected) {
    let next = revision;
    if (revisedIds.has(branch.id)) {
      // 旧形式では同じ枝 ID の複数の版が独立した先端を持つ場合がある。
      next = `${revision}@${branch.revision}`;
      while (keys.has(branchKey({ id: branch.id, revision: next }))) next += '@';
    }
    const key = branchKey({ id: branch.id, revision: next });
    if (keys.has(key)) return fail('duplicate-id', ['branches', 'revision'], key);
    keys.add(key);
    revisedIds.add(branch.id);
    const tip = archive.nodes.find(record => record.executable.id === branch.tip);
    const notes = restoreBranchNotes(branch, tip?.historical).notes
      ?? { interruptionDetails: [], unresolved: [] };
    const landingViewer = getLandingViewer(archive, branch);
    branches.push({ ...branch, notes, revision: next, previousRevision: branch.revision,
      ...(landingViewer && { landingViewer }),
      ...(branch.goal && { goal: { ...branch.goal, result: 'unassessed' } }),
      criticalWindows: branch.criticalWindows.map(id => rename?.before.id === id ? rename.id : id),
      tip: refs.ids.get(branch.tip)!, fork: reviseFork(branch.fork, refs, rename) });
  }
  return { ok: true, value: branches } as const;
}

/** 記録中の手順への参照だけを新版に結び直す。カードや応答の機会の識別子は経路内で保つ。 */
export function reviseNode(node: ExecutableNode, ids: ReadonlyMap<NodeId, NodeId>,
  parentId: NodeId | null, rename: WindowRename): ExecutableNode {
  const revised = (id: NodeId) => ids.get(id) ?? id;
  const { lifecycle, processing, choiceOrigin } = node;
  return { ...node, id: revised(node.id), revisionOf: node.revisionOf ?? node.id, parentId,
    ...(choiceOrigin && { choiceOrigin: { ...choiceOrigin,
      nodeId: revised(choiceOrigin.nodeId) } }),
    lifecycle: reviseLifecycle(lifecycle, revised, rename),
    processing: processing.mode === 'automatic' ? processing : { ...processing,
      committedAt: revised(processing.committedAt) },
    usageTransitions: node.usageTransitions.map(usage => 'procedureNodeId' in usage.commitment
      ? { ...usage, commitment: { procedureNodeId: revised(usage.commitment.procedureNodeId) } }
      : usage),
    clauses: node.clauses.map(clause => ({ ...clause, operations: clause.operations.map(op =>
      op.kind === 'applyRestriction' ? { ...op, restriction: { ...op.restriction,
        startsAt: revised(op.restriction.startsAt) } } : op) })),
  };
}
