import { matchesRecord } from '../decoding/recordEquality';
import type { ExecutableNode } from '../history/history';
import type { NodeId } from '../identifiers';
import type { Catalog } from '../catalog/definitions';
import type { ChainLink } from '../history/chain';
import { getChoicePins, locateChoice, locateChoiceCounterparts, matchesChoicePrefix,
  rebindChoiceClause, type ChoiceStateReader } from './choiceFork';
import type { StepCorrection } from './revisionPlan';
import type { Branch, ChoiceOrigin } from './route';
import { getSharedChoicePremises } from './deckIdentitySelection';
import { failRoute } from './routeMessages';

function copyPrefix(edited: ExecutableNode, outcome: ExecutableNode, origin: ChoiceOrigin,
  catalog: Catalog, resolvingLink?: ChainLink) {
  const before = locateChoice(edited, origin), after = locateChoice(outcome, origin);
  const point = edited.lifecycle, local = outcome.lifecycle;
  if (!before || !after || before.choice.kind !== after.choice.kind || point.kind !== local.kind) {
    return failRoute('fork-point-invalid', ['edit', 'node', 'clauses'], edited.id);
  }
  const { effect, ...clause } = after.clause;
  const choices = [...before.clause.choices.slice(0, before.position),
    ...clause.choices.slice(after.position)];
  const boundClause = { ...clause, clauseKey: before.clause.clauseKey, phase: before.clause.phase,
    ...(before.clause.effect && { effect: before.clause.effect }), choices };
  const prefix = edited.clauses.slice(0, before.index)
    .map(row => rebindChoiceClause(row, edited.id, outcome.id));
  const clauses = [...prefix, boundClause,
    ...outcome.clauses.slice(after.index + 1)];
  const replaced = getSharedChoicePremises(outcome, after.index, after.position);
  const premises = [...getSharedChoicePremises(edited, before.index, before.position),
    ...outcome.premises.filter(premise => !replaced.includes(premise))];
  // 発動の応答先は共有する。新しく開く機会とリンクの ID は各選択のものを保つ。
  let lifecycle = point;
  if (point.kind === 'procedure' && local.kind === 'procedure') {
    const { description, ...window } = local;
    lifecycle = point.description ? { ...window, description: point.description } : window;
  }
  if (point.kind === 'activate' && local.kind === 'activate') {
    const effect = point.link.effect.kind
      ? { ...point.link.effect, revision: local.link.committedAt } : point.link.effect;
    const chainId = point.link.number === 1 ? local.link.chainId : point.link.chainId;
    lifecycle = { ...point, link: { ...point.link, effect, chainId, id: local.link.id,
      committedAt: local.link.committedAt }, opens: { ...local.opens, chainId } };
  }
  let versions = edited.versions;
  if (!matchesRecord(versions.definitions, outcome.versions.definitions)) {
    const { shared } = getChoicePins(edited, before.index, catalog, resolvingLink);
    const { local } = getChoicePins(outcome, after.index, catalog, resolvingLink);
    versions = { ...versions, definitions: [...shared, ...local.filter(pin =>
      !shared.some(ref => matchesRecord(ref, pin)))] };
  }
  return { ok: true, value: { ...outcome, actor: edited.actor, phase: edited.phase,
    versions, premises, lifecycle, clauses } } as const;
}

/** 現行の先端から親と選択元をたどり、過去の枝にしか残っていない手順を除く。 */
export function collectCurrentNodes(nodes: ReadonlyMap<NodeId, ExecutableNode>,
  branches: readonly Branch[]) {
  const onPath = new Set(branches.map(branch => branch.tip));
  for (const id of onPath) {
    const parent = nodes.get(id)?.parentId;
    if (parent) onPath.add(parent);
  }
  const needed = new Set(onPath);
  for (const id of needed) {
    const node = nodes.get(id);
    if (node?.parentId) needed.add(node.parentId);
    if (node?.choiceOrigin) needed.add(node.choiceOrigin.nodeId);
  }
  return { needed, onPath };
}

type CurrentNodes = ReturnType<typeof collectCurrentNodes>;

function findRecordedLink(nodes: ReadonlyMap<NodeId, ExecutableNode>, node: ExecutableNode) {
  const point = node.lifecycle;
  if (point.kind !== 'resolve') return;
  const visited = new Set<NodeId>();
  let parent = node.parentId && nodes.get(node.parentId);
  while (parent && !visited.has(parent.id)) {
    const at = parent.lifecycle;
    if (at.kind === 'activate' && at.link.chainId === point.chainId
      && at.link.id === point.linkId) return at.link;
    visited.add(parent.id);
    parent = parent.parentId && nodes.get(parent.parentId);
  }
}

function collectDependencies(nodes: ReadonlyMap<NodeId, ExecutableNode>, current: CurrentNodes,
  catalog: Catalog, readState?: ChoiceStateReader) {
  const children = new Map<NodeId, NodeId[]>();
  const choices = new Map<NodeId, { other: ExecutableNode; origin: ChoiceOrigin }[]>();
  const sources = new Map<NodeId, NodeId>();
  const active = [...current.onPath].flatMap(id => nodes.get(id) ?? []);
  function connect(node: ExecutableNode, other: ExecutableNode, origin: ChoiceOrigin) {
    const edges = choices.get(node.id) ?? [];
    edges.push({ other, origin });
    choices.set(node.id, edges);
  }
  for (const id of current.needed) {
    const node = nodes.get(id);
    if (!node) continue;
    const { parentId, choiceOrigin } = node;
    if (parentId) children.set(parentId, [...children.get(parentId) ?? [], id]);
    if (!choiceOrigin) continue;
    const source = nodes.get(choiceOrigin.nodeId);
    if (!source || !locateChoiceCounterparts(source, node, choiceOrigin)) continue;
    connect(node, source, choiceOrigin);
    connect(source, node, choiceOrigin);
    if (current.onPath.has(source.id)) continue;
    // 選択元だけが改訂された場合も、元の参照で旧版を読めるまま現行の選択を探す。
    const lineage = source.revisionOf ?? source.id;
    const link = findRecordedLink(nodes, node);
    const counterparts = active.filter(other => other.id !== node.id
      && (other.revisionOf ?? other.id) === lineage
      && matchesChoicePrefix(other, node, choiceOrigin, catalog, link, readState));
    for (const other of counterparts) {
      connect(node, other, choiceOrigin);
      connect(other, node, choiceOrigin);
    }
    if (counterparts.length === 1) sources.set(id, counterparts[0].id);
  }
  return { choices, children, sources };
}

/** 選択元との境界ごとに訂正の前後を照合し、変わった共通部分だけを隣の選択へ渡す。 */
export function collectEditScope(nodes: ReadonlyMap<NodeId, ExecutableNode>, current: CurrentNodes,
  target: ExecutableNode, edit: StepCorrection, catalog: Catalog, readState?: ChoiceStateReader) {
  const { choices, children, sources } = collectDependencies(nodes, current, catalog, readState);
  const replacement = edit.kind === 'replace'
    ? { ...target, ...edit.node, revisionOf: target.revisionOf ?? target.id } : target;
  const updates = new Map([[target.id, replacement]]);
  for (const [id, edited] of updates) {
    for (const { other, origin } of choices.get(id) ?? []) {
      if (updates.has(other.id)) continue;
      if (edit.kind === 'insertBefore') {
        updates.set(other.id, other);
        continue;
      }
      const original = nodes.get(id)!;
      const link = findRecordedLink(nodes, edited);
      if (matchesChoicePrefix(original, edited, origin, catalog, link, readState)) continue;
      const merged = copyPrefix(edited, other, origin, catalog, link);
      if (!merged.ok) return merged;
      updates.set(other.id, merged.value);
    }
  }
  const subtree = new Set(updates.keys());
  for (const id of subtree) children.get(id)?.forEach(child => subtree.add(child));
  return { ok: true, value: { updates, subtree, sources } } as const;
}
