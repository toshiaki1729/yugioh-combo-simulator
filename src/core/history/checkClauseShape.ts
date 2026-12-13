import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import { isAdditionProhibited } from '../operations/handAddition';
import { failOperation } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import { tryResolutionOptions } from './activationChoicePlan';
import { canPerformMandatorySummon, getResolutionProcess } from './activationContract';
import type { ProcessContext } from './activationProcessFacts';
import { checkProcessGroup } from './activationProcessGroup';
import type { startBinding } from './bindClauses';
import type { ChainLink, LinkResolution } from './chain';
import type { ClauseOutcome, ExecutableNode } from './history';
import { failNode, locateFailure, matchesNegationReason } from './historyMessages';
import { checkMandatoryTargets } from './mandatoryTargets';
import { canNegateTarget, getActivationSource, matchesPresence } from './responseBinding';
import { checkChoiceInstances } from './selectedCard';

/** 記録の段階・成否・選択が同じ節に属することを確かめる。 */
export function checkClauseShape(node: ExecutableNode, index: number,
  effect: EffectDefinition | undefined, definition: EffectClause | undefined,
  expected: ClauseOutcome['phase'] | null, resolution?: LinkResolution) {
  const clause = node.clauses[index];
  const { clauseKey, phase, status } = clause;
  const path = ['clauses', index];
  if (phase !== expected || (definition && definition.phase !== phase)) {
    return failNode('clause-phase-invalid', node.id, path, clauseKey, clauseKey);
  }
  if (effect && (status === 'applied' || clause.operations.length)
    && !effect.timing.phases.includes(node.phase)) {
    return failNode('effect-timing-invalid', node.id, path, node.id, clauseKey);
  }
  if (phase === 'turnEnd' && (status !== 'applied' || clause.effect || clause.choices.length
    || clause.operations.some(op => op.kind !== 'expireRestriction'))) {
    return failNode('clause-outcome-invalid', node.id, path, clauseKey, clauseKey);
  }
  const skipped = status === 'skipped';
  const invalidResult = (skipped && clause.operations.length > 0)
    || (status === 'failed' && phase !== 'resolution')
    || (status !== 'applied' && (!clause.reason.trim() || !clause.code.trim()
      || !matchesNegationReason(clause.code, resolution)));
  const negated = resolution && resolution !== 'normal';
  if (invalidResult || (negated && (!skipped || clause.choices.length > 0))) {
    return failNode('clause-outcome-invalid', node.id, path, clauseKey, clauseKey);
  }
  for (const [choiceIndex, choice] of clause.choices.entries()) {
    const bindings = effect?.clauses.filter(entry =>
      entry.choices.some(candidate => candidate.key === choice.choiceKey));
    if (bindings?.length && bindings.every(entry => entry.phase !== phase)) {
      return failNode('clause-phase-invalid', node.id, [...path, 'choices', choiceIndex],
        clauseKey, clauseKey);
    }
  }
}

/** 成否は節の適用直前の盤面で照合する。発動後に選択肢がすべて失われることもある。 */
export function checkClauseResult(state: GameState, node: ExecutableNode, index: number,
  catalog: Catalog, entry: EffectClause | undefined, binding: ReturnType<typeof startBinding>,
  link?: ChainLink, declaredName?: number) {
  const clause = node.clauses[index];
  const respondedLink = link && binding.respondedLink;
  const missing = checkChoiceInstances(state, clause, node, index)
    ?? checkMandatoryTargets(state, catalog, entry, clause, node, link, declaredName, index);
  if (missing) return missing;
  const triggerSource = getActivationSource(state, respondedLink) ?? null;
  const invalid = () => failNode('clause-outcome-invalid', node.id, ['clauses', index],
    clause.clauseKey, clause.clauseKey);
  const claimsProhibition = clause.status !== 'applied' && clause.code === 'addition-prohibited';
  const isProhibited = (claimsProhibition || clause.status === 'failed')
    && entry?.capability === 'supported' && isAdditionProhibited(state, node.actor, entry.action);
  if (claimsProhibition && (clause.phase !== 'resolution' || clause.operations.length
    || !isProhibited)) return invalid();
  if (!matchesPresence(state, clause, entry, link, respondedLink, node.id,
    node.versions.evaluator, catalog, declaredName)) return invalid();
  if (clause.status === 'failed' && entry?.capability === 'supported' && link && binding.main) {
    const context = { state, catalog, link, triggerSource, effect: binding.main, declaredName,
      evaluator: node.versions.evaluator };
    if (entry.action.kind === 'negateInstance') {
      const activation = binding.groups.get(binding.main)!.activation;
      const canApply = canNegateTarget(state, entry, activation, node.actor, catalog,
        node.versions.evaluator);
      if (canApply || (canApply === false && clause.operations.length)) return invalid();
      if (canApply === false) binding.verifiedFailures.add(index);
    }
    const requiresSource = entry.action.kind === 'summon' && entry.action.materials?.requiresSource;
    if (requiresSource && canPerformMandatorySummon(context, entry)) return invalid();
    // 実行可能な別の処理があれば、前提の成立しない方を選んで処理を省けない。
    if (entry.isMandatory && entry.whenOption
      && (isProhibited || isOptionPrerequisite(entry, binding.main))) {
      const group = binding.groups.get(binding.main)!;
      const activationClauses = binding.main.clauses.flatMap(({ key, phase }) => {
        if (phase !== 'activation') return [];
        const recorded = group.activation.find(row => row.clauseKey === key);
        if (!recorded && !group.applied.has(key)) return [];
        return [{ clauseKey: key, phase, status: 'applied' as const, operations: [],
          choices: recorded?.choices ?? [] }];
      });
      const facts = { ...context, activationClauses, resolutionBinding: group };
      const { choiceKey, optionKey } = entry.whenOption;
      const excluded = entry.action.kind === 'choose' ? undefined : optionKey;
      if (!canChooseAlternative(facts, choiceKey, excluded)) {
        return { ok: true, triggerSource } as const;
      }
      if (!isProhibited) return invalid();
      const choice = group.choices.find(row => row.choiceKey === entry.subjectChoice);
      const subject = choice && 'cards' in choice ? choice.cards[0] : link.source.instanceId;
      return locateFailure(failOperation('restriction-violated', subject), node, clause,
        ['clauses', index]);
    }
  }
  return { ok: true, triggerSource } as const;
}

// 独立した処理が残るなら、選択肢全体が不発になったとは限らない。
function isOptionPrerequisite(step: EffectClause, effect: EffectDefinition) {
  const gate = step.whenOption;
  if (!gate || step.capability !== 'supported'
    || (step.action.kind !== 'choose' && step.action.kind !== 'checkPresence')) return false;
  const blocked = new Set([step.key]);
  for (const row of effect.clauses) {
    if (row === step || row.phase !== 'resolution' || row.whenOption?.choiceKey !== gate.choiceKey
      || row.whenOption.optionKey !== gate.optionKey) continue;
    if (!row.requiresApplied || !blocked.has(row.requiresApplied)) return false;
    blocked.add(row.key);
  }
  return blocked.size > 1;
}

// 後続が参照する選択と存在確認は、その処理の試算に含まれる。
function isProcessPrerequisite(step: EffectClause, steps: readonly EffectClause[]) {
  if (step.capability !== 'supported'
    || (step.action.kind !== 'choose' && step.action.kind !== 'checkPresence')) return false;
  return steps.some(row => {
    if (row.requiresApplied === step.key) return true;
    const materials = row.capability === 'supported' && row.action.kind === 'summon'
      ? row.action.materials?.choiceKey : undefined;
    return step.choices.some(pick => row.subjectChoice === pick.key || materials === pick.key);
  });
}

/** 発動時の選択は固定し、解決時の別の選択肢は実行できないと確かめた場合だけ除く。 */
function canChooseAlternative(context: ProcessContext, choiceKey: string, excluded?: string) {
  const { effect, activationClauses } = context;
  const rows = effect.clauses.filter(row => row.phase === 'resolution');
  const choice = rows.flatMap(row => row.choices).find(row => row.key === choiceKey);
  if (choice?.kind !== 'option') return false;
  const contract = { effect, before: context, clauses: activationClauses };
  return choice.optionKeys.some(option => {
    if (option === excluded) return false;
    const steps = rows.filter(row => row.isMandatory && row.whenOption?.choiceKey === choice.key
      && row.whenOption.optionKey === option);
    const impossible = new Set<string>();
    for (const step of steps) {
      // 不発の節を前提とする処理だけを除く。独立した後続の処理は残る。
      if (step.requiresApplied && impossible.has(step.requiresApplied)) {
        impossible.add(step.key);
        continue;
      }
      if (isProcessPrerequisite(step, steps)) continue;
      const process = getResolutionProcess(contract, step.key);
      if (!process) return true;
      const result = tryResolutionOptions(context, facts =>
        checkProcessGroup(facts, [process], 'ordered'));
      if (result.kind !== 'disproved') return true;
      impossible.add(step.key);
    }
    return impossible.size === 0;
  });
}

