import type { Catalog } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import { evaluateConditions } from './evaluateConditions';
import type { ExecutableNode } from './history';
import { failNode } from './historyMessages';

/** 手札発動の許可元については、条件を確認できなかった理由も従来どおり返す。 */
export function checkPermissionConditions(state: GameState, node: ExecutableNode,
  provider: ChainLink | undefined, catalog: Catalog) {
  if (node.lifecycle.kind !== 'activate' || !provider) return;
  const definition = findEffectDefinition(catalog, provider.effect);
  if (!definition?.conditions.length) return;
  const path = ['lifecycle', 'link', 'handActivationPermission', 'effect'];
  const result = evaluateConditions(state, catalog, definition.conditions, provider.actor,
    provider.source, node.versions.evaluator);
  if (result.kind === 'satisfied') return;
  if (result.kind === 'disproved') return failNode('permission-condition-unmet', node.id, path);
  if (result.cause === 'hidden') return failNode('permission-zone-unknown', node.id, path,
    result.zone);
  if (result.cause === 'unsupported') return failNode('permission-condition-manual', node.id, path);
  return { ok: false, status: '情報不足', diagnostic: { ...result.finding, nodeId: node.id,
    path: [...path, 'conditions', ...result.finding.path] } } as const;
}
