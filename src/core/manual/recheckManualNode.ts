import type { Catalog, Condition } from '../catalog/definitions';
import { findCurrentDefinitions } from '../operations/effectPlacement';
import type { ExecutableNode } from '../history/history';
import type { NodeId } from '../identifiers';
import type { ManualClause } from './manual';
import { isPlayerDescribed } from './playerDescribed';

function readLegacyClause(node: ExecutableNode, path: readonly ExecutableNode[]): ManualClause[] {
  const active = node.clauses.filter(entry => entry.status !== 'skipped');
  if (active.length !== 1) return [];
  const { clauseKey, phase, effect } = active[0];
  if (phase === 'turnEnd' || phase === 'chainClose') return [];
  const pinned = node.versions.definitions;
  const point = node.lifecycle;
  let main = point.kind === 'activate' ? point.link.effect : undefined;
  if (point.kind === 'resolve' && !effect) {
    const activation = path.find(({ lifecycle }) => lifecycle.kind === 'activate'
      && lifecycle.link.chainId === point.chainId && lifecycle.link.id === point.linkId)?.lifecycle;
    if (activation?.kind === 'activate') main = activation.link.effect;
  }
  const procedure = point.kind === 'procedure' && pinned.length === 1
    && pinned[0].domain === 'procedure' ? pinned[0] : undefined;
  const reference = effect ?? main ?? procedure;
  return reference ? [{ clauseKey, phase, effect: reference }] : [];
}

/** 指定したカタログで当時の手動処理の節を照合できるかを返す。手の合法性は判定しない。 */
export function recheckManualNode(node: ExecutableNode, catalog: Catalog,
  path: readonly ExecutableNode[] = []) {
  const { processing, id: nodeId } = node;
  if (processing.mode === 'automatic') return { nodeId, status: 'automatic' } as const;
  if (isPlayerDescribed(node)) return { nodeId, status: 'not-verifiable' } as const;
  const manual = processing.manualClauses ?? readLegacyClause(node, path);
  const permission = processing.manualPermission;
  if (!manual.length && !permission) return { nodeId, status: 'unrecorded' } as const;
  const clauses = manual.map(({ effect, clauseKey, phase }) => {
    const revisions = findCurrentDefinitions(catalog, effect);
    const definition = revisions.length === 1 ? revisions[0] : undefined;
    const clause = definition?.clauses.find(entry =>
      entry.key === clauseKey && entry.phase === phase);
    return { effect, clauseKey, phase, revision: definition?.revision,
      capability: clause?.capability ?? (revisions.length > 1 ? 'ambiguous' : 'missing') } as const;
  });
  function canCheck(condition: Condition): boolean {
    if (condition.kind === 'all' || condition.kind === 'any') {
      return condition.conditions.every(canCheck);
    }
    return condition.kind === 'present' || condition.kind === 'absent'
      || condition.kind === 'outsideDamageStep';
  }
  const revisions = permission ? findCurrentDefinitions(catalog, permission) : [];
  const grant = revisions.length === 1 ? revisions[0] : undefined;
  const canCheckGrant = !permission || (grant?.permitsQuickPlayFromHand
    && grant.conditions.every(canCheck));
  const status = canCheckGrant && clauses.every(entry => entry.capability === 'supported')
    ? 'now-verifiable' : 'not-verifiable';
  return { nodeId, status, clauses, ...(permission && { manualPermission: permission,
    canCheckPermission: Boolean(canCheckGrant) }) } as const;
}

/** 着地点の確定元から、この経路で手動処理した発動・解決の各節をたどる。 */
export function recheckManualCommitment(path: readonly ExecutableNode[], committedAt: NodeId,
  catalog: Catalog) {
  const nodes = path.filter(({ processing }) =>
    processing.mode === 'manual' && processing.committedAt === committedAt)
    .map(node => recheckManualNode(node, catalog, path));
  if (!nodes.length) return { committedAt, status: 'unrecorded', nodes } as const;
  const status = nodes.every(node => node.status === 'now-verifiable')
    ? 'now-verifiable' : 'not-verifiable';
  return { committedAt, status, nodes } as const;
}
