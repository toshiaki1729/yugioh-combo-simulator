import type { Catalog, ChoiceDefinition, EffectClause } from '../catalog/definitions';
import type { GameState } from '../state/gameState';
import { countRecordedMatches } from '../state/recordedSelectorCount';
import { activationContractMessages } from './historyMessages';
import type { ChainLink } from './chain';
import type { ClauseOutcome, ExecutableNode } from './history';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from './history';
import { getActivationSource, getRespondedLink } from './responseBinding';

/** 必須の対象を記録しない発動は、発動条件の不成立として返す。 */
export function failMissingActivationTarget(node: ExecutableNode, index: number,
  position?: number) {
  const path = ['clauses', index, 'choices'];
  if (position !== undefined) path.push(position, 'cards');
  return { ok: false, status: '条件を満たさない', diagnostic: {
    code: 'activation-required-target-omitted', reason: activationContractMessages.requiredTarget,
    path, nodeId: node.id, clauseKey: node.clauses[index].clauseKey,
  } } as const;
}

/** 対象がいなければ省略する強制効果の、選択時点での最小枚数を求める。 */
export function getTargetMinimum(state: GameState, catalog: Catalog, link: ChainLink,
  choice: Extract<ChoiceDefinition, { minimum: number }>, evaluator = CURRENT_EVALUATOR_VERSION,
  declaredName?: number) {
  if (choice.kind !== 'targets' || !choice.requiredWhenAvailable
    || !isEvaluatorAtLeast(evaluator, '7')) return { ok: true, value: choice.minimum } as const;
  const result = countRecordedMatches(state, catalog, { ...choice.selector, forTarget: true }, 1, {
    actor: link.actor, source: link.source, evaluator, declaredName,
    triggerSource: getActivationSource(state, getRespondedLink(state, link)) ?? null,
  });
  if (result.kind === 'unknown') {
    return { ok: false, status: '情報不足', diagnostic: result.diagnostic } as const;
  }
  return { ok: true, value: result.kind === 'enough' ? 1 : 0 } as const;
}

/** 選べる対象を省略した発動を、その選択の位置で拒否する。 */
export function checkMandatoryTargets(state: GameState, catalog: Catalog,
  entry: EffectClause | undefined, clause: ClauseOutcome, node: ExecutableNode,
  link: ChainLink | undefined, declaredName: number | undefined, index: number) {
  if (!entry || !link || node.lifecycle.kind !== 'activate' || clause.status !== 'applied') return;
  const path = ['clauses', index, 'choices'];
  for (const choice of entry.choices) {
    if (choice.kind !== 'targets' || !choice.requiredWhenAvailable) continue;
    const selected = clause.choices.find(row => row.choiceKey === choice.key);
    if (selected?.kind !== 'targets' || selected.cards.length) continue;
    const minimum = getTargetMinimum(state, catalog, link, choice, node.versions.evaluator,
      declaredName);
    if (!minimum.ok) return { ...minimum, diagnostic: { ...minimum.diagnostic,
      path, nodeId: node.id, clauseKey: clause.clauseKey } };
    if (minimum.value) {
      return failMissingActivationTarget(node, index, clause.choices.indexOf(selected));
    }
  }
}
