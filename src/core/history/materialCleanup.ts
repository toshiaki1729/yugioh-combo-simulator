import type { EffectClause } from '../catalog/definitions';
import type { ClauseOutcome, ExecutableNode } from './history';

type Operation = ClauseOutcome['operations'][number];

/** 評価器 4 から、選んだ素材と、その素材に付いていたカードの移動を区別する。 */
export const materialRuleVersion = 4;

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
