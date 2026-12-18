import type { Catalog, EffectReference } from '../catalog/definitions';
import type { RecordPath } from '../decoding/decoder';
import type { ClauseOutcome, ExecutableNode, LifecyclePoint } from '../history/history';
import { getChoiceForEvaluation } from '../history/chain';
import { CURRENT_EVALUATOR_VERSION } from '../history/history';
import type { CardNameResolver } from '../history/activationConditions';
import { failNode, rejudgmentMessages } from '../history/historyMessages';
import type { Judgment } from '../judgment/judgment';
import { recheckManualNode } from '../manual/recheckManualNode';
import { findCurrentDefinitions } from '../operations/effectPlacement';

type Resolve = (ref: EffectReference, at: RecordPath) => EffectReference;
type Operation = ClauseOutcome['operations'][number];

function rebindLifecycle(point: LifecyclePoint, resolve: Resolve): LifecyclePoint {
  if (point.kind === 'activate') {
    const { link } = point;
    if (link.effect.kind) return point;
    const permission = link.handActivationPermission;
    return { ...point, link: { ...link,
      effect: resolve(link.effect, ['lifecycle', 'link', 'effect']),
      ...(permission && { handActivationPermission: { ...permission, effect: resolve(
        permission.effect, ['lifecycle', 'link', 'handActivationPermission', 'effect']) } }) } };
  }
  if ('triggerOrder' in point && point.triggerOrder) {
    return { ...point, triggerOrder: point.triggerOrder.map((row, index) => ({ ...row,
      effect: resolve(row.effect, ['lifecycle', 'triggerOrder', index, 'effect']) })) };
  }
  return point;
}

function rebindOperation(op: Operation, at: RecordPath, resolve: Resolve): Operation {
  if (op.kind === 'summon' && op.asMonster) {
    return { ...op, asMonster: { ...op.asMonster,
      effect: resolve(op.asMonster.effect, [...at, 'asMonster', 'effect']) } };
  }
  if (op.kind === 'move' && op.placementEffect) {
    return { ...op, placementEffect: { ...op.placementEffect,
      effect: resolve(op.placementEffect.effect, [...at, 'placementEffect', 'effect']) } };
  }
  if (op.kind === 'move' && op.replacedBy?.effect) {
    return { ...op, replacedBy: { ...op.replacedBy,
      effect: resolve(op.replacedBy.effect, [...at, 'replacedBy', 'effect']) } };
  }
  return op;
}

/** 再確認用の写しでだけ各参照を現行版に結び直し、確定時の選択と操作を保つ。 */
export function rebindDefinitions(node: ExecutableNode, catalog: Catalog,
  path: readonly ExecutableNode[], getName?: CardNameResolver) {
  let issue: Judgment | undefined;
  function resolve(ref: EffectReference, at: RecordPath) {
    const candidates = findCurrentDefinitions(catalog, ref);
    if (candidates.length === 1) return { ...ref, revision: candidates[0].revision };
    const code = candidates.length ? 'definition-ambiguous' : 'definition-missing';
    const { status, diagnostic } = failNode(code, node.id, at, ref.effectKey);
    const name = getName?.({ kind: 'known', konamiId: ref.konamiId });
    if (name) diagnostic.reason = rejudgmentMessages[code](name);
    issue ??= { status, scope: 'clause', origin: 'recomputed', finding: diagnostic,
      evidenceIds: [] };
    return ref;
  }
  const definitions = node.versions.definitions.map((ref, i) =>
    resolve(ref, ['versions', 'definitions', i]));
  const manual = recheckManualNode(node, catalog, path);
  let processing = node.processing;
  if (processing.mode === 'manual') {
    const { manualClauses, manualPermission, ...notes } = processing;
    const permission = manualPermission
      && resolve(manualPermission, ['processing', 'manualPermission']);
    const claims = manualClauses?.flatMap((row, i) => {
      const effect = resolve(row.effect, ['processing', 'manualClauses', i, 'effect']);
      const supported = 'clauses' in manual && manual.clauses[i]?.capability === 'supported';
      return supported ? [] : [{ ...row, effect }];
    });
    processing = !permission && manual.status === 'now-verifiable' ? { mode: 'automatic' }
      : { ...notes, ...(claims && { manualClauses: claims }),
        ...(permission && { manualPermission: permission }) };
  }
  const executable: ExecutableNode = { ...node, processing,
    versions: { ...node.versions, evaluator: CURRENT_EVALUATOR_VERSION, definitions },
    lifecycle: rebindLifecycle(node.lifecycle, resolve),
    fieldEntryDefinitions: node.fieldEntryDefinitions?.map((ref, i) =>
      resolve(ref, ['fieldEntryDefinitions', i])),
    fieldEntries: node.fieldEntries?.map((row, i) => ({ ...row,
      effect: resolve(row.effect, ['fieldEntries', i, 'effect']) })),
    usageTransitions: node.usageTransitions.map((row, i) => ({ ...row,
      effect: resolve(row.effect, ['usageTransitions', i, 'effect']) })),
    clauses: node.clauses.map((row, i) => ({ ...row,
      choices: row.choices.map(choice => getChoiceForEvaluation(choice, 'rejudge')),
      ...(row.effect && { effect: resolve(row.effect, ['clauses', i, 'effect']) }),
      operations: row.operations.map((op, j) =>
        rebindOperation(op, ['clauses', i, 'operations', j], resolve)) })),
  };
  return { executable, issue, manual };
}
