import type { Catalog, EffectReference } from '../catalog/definitions';
import type { Diagnostic } from '../judgment/judgment';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { ClauseOutcome, ExecutableNode } from './history';
import type { startBinding } from './bindClauses';
import type { ChainLink } from './chain';
import type { GameState } from '../state/gameState';
import { failNode } from './historyMessages';

interface ReferenceUse {
  ref: EffectReference;
  path: Diagnostic['path'];
}

/** 解決する節の本体は、解決手順で選び直さず、発動したリンクから引く。 */
export function findResolvingLink(state: GameState, node: ExecutableNode) {
  const point = node.lifecycle;
  return point.kind === 'resolve'
    ? state.chain?.links.find(entry => entry.link.id === point.linkId) : undefined;
}

/** 記録上の解決には、同じ経路でそのリンクを発動した時点の版を使う。 */
export function findRecordedActivation(node: ExecutableNode, path: readonly ExecutableNode[]) {
  const point = node.lifecycle;
  if (point.kind === 'activate') return point.link;
  if (point.kind !== 'resolve') return;
  for (const { lifecycle } of path) {
    if (lifecycle.kind === 'activate' && lifecycle.link.chainId === point.chainId
      && lifecycle.link.id === point.linkId) return lifecycle.link;
  }
}

/** 節に明記されない召喚手順も含め、本体と補助定義を同じ版の一覧から選ぶ。 */
export function getBindingDefinitions(node: ExecutableNode, catalog: Catalog,
  link?: ChainLink, auxiliary: readonly EffectReference[] = []) {
  const permission = link?.handActivationPermission;
  const refs = [...(permission ? [permission.effect] : []), ...auxiliary,
    ...node.versions.definitions, ...node.clauses.flatMap(c => c.effect ?? [])];
  const pins = new Map(refs.map(ref => [findEffectDefinition(catalog, ref), ref]));
  const procedures = [...pins.keys()].filter(def => node.lifecycle.kind === 'procedure'
    && def?.timing.opportunity === 'procedure');
  const procedure = procedures.length === 1 ? procedures[0] : undefined;
  const main = link ? findEffectDefinition(catalog, link.effect) : procedure;
  const mainPin = link ? link.effect : procedure && pins.get(procedure);
  return { definitions: pins.keys(), procedures, main,
    mainPin: link?.effect.kind ? undefined : mainPin };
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

/** 節が使う版を操作中の参照も含めて集め、診断の位置を保つ。 */
export function getClauseReferences(clause: ClauseOutcome, index: number) {
  const path = ['clauses', index];
  const uses: ReferenceUse[] = [];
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
  return uses;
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
  uses.push(...node.clauses.flatMap(getClauseReferences));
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

/** 処理した節と、登場に結び付いた召喚条件の根拠を記録する。 */
export function collectBindingEvidence(binding: ReturnType<typeof startBinding>,
  node: ExecutableNode, catalog: Catalog) {
  const definitions = [...binding.groups.keys()];
  const evidence = definitions.flatMap(definition => [...definition.evidenceIds,
    ...definition.clauses.filter(entry => binding.groups.get(definition)?.seen.has(entry.key))
      .map(entry => entry.evidenceId)]);
  for (const pin of node.fieldEntryDefinitions ?? []) {
    const effect = findEffectDefinition(catalog, pin);
    if (effect?.fusionMaterials || effect?.summonPolicy) evidence.push(...effect.evidenceIds);
  }
  return [...new Set(evidence)];
}
