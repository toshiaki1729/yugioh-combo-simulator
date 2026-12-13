import type { EffectClause } from '../catalog/definitions';
import type { ClauseOutcome, ExecutableNode } from './history';
import { isEvaluatorAtLeast, usesResponseRules } from './history';
import { findFieldSpellReplacement, findResolutionFieldSpellReplacement }
  from '../operations/fieldSpellReplacement';
import { isActivationPlacement } from './activationConditions';

type Operation = ClauseOutcome['operations'][number];

/** 評価器 4 から、選んだ素材と、その素材に付いていたカードの移動を区別する。 */
export const materialRuleVersion = 4;

/** 発動や召喚で付随するルール処理を、定義が指定した操作の枚数から除く。 */
export function getRuleCleanup(node: ExecutableNode, index: number, entry?: EffectClause) {
  const cleanup = getMaterialCleanup(node, index, entry);
  if (usesResponseRules(node.versions.evaluator) && node.lifecycle.kind === 'activate'
    && entry && isActivationPlacement(entry)) {
    const send = findFieldSpellReplacement(node.lifecycle.link, node.clauses[index].operations);
    if (send) cleanup.add(send);
  } else if (isEvaluatorAtLeast(node.versions.evaluator, '7') && node.lifecycle.kind === 'resolve'
    && entry?.capability === 'supported' && entry.action.kind === 'move'
    && entry.action.to === 'fieldSpell' && entry.action.reason === 'place'
    && entry.action.cause === 'effect') {
    const send = findResolutionFieldSpellReplacement(node.clauses[index].operations);
    if (send) cleanup.add(send);
  }
  return cleanup;
}

/** 召喚の直前に、その素材の登場に付いているカードだけをルールで墓地へ送れる。 */
export function getMaterialCleanup(node: ExecutableNode, index: number, entry?: EffectClause) {
  const cleanup = new Set<Operation>();
  if (Number(node.versions.evaluator) < materialRuleVersion || entry?.capability !== 'supported'
    || entry.action.kind !== 'summon' || !entry.action.materials) return cleanup;
  const { operations } = node.clauses[index];
  let summon: Extract<Operation, { kind: 'summon' }> | undefined;
  for (let i = operations.length - 1; i >= 0; i--) {
    const op = operations[i];
    if (op.kind === 'summon') {
      summon = op.method === 'xyz' ? undefined : op;
      continue;
    }
    if (summon && op.kind === 'move' && op.cause === 'rule' && op.reason === 'send'
      && op.card.location.zone === 'material' && op.to.zone === 'graveyard') {
      const { host } = op.card.location;
      if (summon.materials.some(({ card }) => card.instanceId === host.instanceId
        && 'occurrenceId' in card.location && card.location.occurrenceId === host.occurrenceId)) {
        cleanup.add(op);
        continue;
      }
    }
    summon = undefined;
  }
  return cleanup;
}
