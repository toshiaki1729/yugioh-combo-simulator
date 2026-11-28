import type { Catalog, EffectReference } from '../catalog/definitions';
import type { Diagnostic } from '../judgment/judgment';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { ClauseOutcome, ExecutableNode } from './history';
import type { startBinding } from './bindClauses';
import type { ChainLink } from './chain';
import { failNode } from './historyMessages';

interface ReferenceUse {
  ref: EffectReference;
  path: Diagnostic['path'];
}

/** 節が参照する定義と、それを適用するリンクを選ぶ。 */
export function getClauseBinding(clause: ClauseOutcome, binding: ReturnType<typeof startBinding>,
  catalog: Catalog) {
  const definition = clause.effect ? findEffectDefinition(catalog, clause.effect) : binding.main;
  const entry = definition?.clauses.find(entry => entry.key === clause.clauseKey);
  const grant = binding.permissionLink;
  const link = definition === binding.main ? binding.link : undefined;
  const usesGrant = grant && definition
    && definition === findEffectDefinition(catalog, grant.effect);
  return { definition, entry, link: usesGrant ? grant : link };
}

/** 手の版一覧と実際に参照する効果の版を照合し、未収録の出典を残す。 */
export function checkBindingReferences(node: ExecutableNode, catalog: Catalog, link?: ChainLink,
  auxiliary: readonly EffectReference[] = []) {
  const pins = node.versions.definitions.map((ref, index) =>
    ({ ref, path: ['versions', 'definitions', index] }));
  const uses: ReferenceUse[] = auxiliary.map(ref => ({ ref, path: ['lifecycle', 'linkId'] }));
  if (link && !link.effect.kind) {
    const path = node.lifecycle.kind === 'activate' ? ['lifecycle', 'link', 'effect']
      : ['lifecycle', 'linkId'];
    uses.push({ ref: link.effect, path });
    if (link.handActivationPermission) {
      uses.push({ ref: link.handActivationPermission.effect,
        path: node.lifecycle.kind === 'activate'
          ? ['lifecycle', 'link', 'handActivationPermission', 'effect'] : path });
    }
  }
  for (const [index, clause] of node.clauses.entries()) {
    const path = ['clauses', index];
    if (clause.effect) uses.push({ ref: clause.effect, path: [...path, 'effect'] });
    for (const [offset, op] of clause.operations.entries()) {
      const at = [...path, 'operations', offset];
      if (op.kind === 'summon' && op.asMonster) {
        uses.push({ ref: op.asMonster.effect, path: [...at, 'asMonster', 'effect'] });
      }
      if (op.kind === 'move' && op.placementEffect) {
        uses.push({ ref: op.placementEffect.effect, path: [...at, 'placementEffect', 'effect'] });
      }
      if (op.kind === 'move' && op.replacedBy?.effect) {
        uses.push({ ref: op.replacedBy.effect, path: [...at, 'replacedBy', 'effect'] });
      }
    }
  }
  for (const [index, usage] of node.usageTransitions.entries()) {
    uses.push({ ref: usage.effect, path: ['usageTransitions', index, 'effect'] });
  }
  if ('triggerOrder' in node.lifecycle) {
    for (const [index, trigger] of (node.lifecycle.triggerOrder ?? []).entries()) {
      if ('kind' in trigger.effect && trigger.effect.kind === 'playerDescribed') {
        return { invalid: failNode('trigger-order-invalid', node.id, ['lifecycle', 'triggerOrder',
          index, 'effect']) };
      }
      uses.push({ ref: trigger.effect, path: ['lifecycle', 'triggerOrder', index, 'effect'] });
    }
  }
  const references = [...pins, ...uses];
  for (const { ref, path } of pins) {
    if (references.some(({ ref: other }) => ref.konamiId === other.konamiId
      && ref.effectKey === other.effectKey && ref.domain === other.domain
      && (ref.revision !== other.revision || ref.printedLabel !== other.printedLabel))) {
      return { invalid: failNode('definition-pin-mismatch', node.id, path, ref.effectKey) };
    }
  }
  const missing = references.find(({ ref }) => !findEffectDefinition(catalog, ref));
  if (missing) {
    const issue = failNode('definition-missing', node.id, missing.path, missing.ref.effectKey);
    return { missing: { status: issue.status, origin: 'recomputed', scope: 'clause',
      finding: issue.diagnostic, evidenceIds: [] } as const };
  }
  return {};
}
