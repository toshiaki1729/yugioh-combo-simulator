import type { ResponseSearch } from './responseSearch';
import type { ActivationBinding, ActivationRequirement } from '../catalog/activationContract';
import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import { findResolutionClause, listProcessSubjects } from '../catalog/clauseSubjects';
import { matchesRecord } from '../decoding/recordEquality';
import type { Judgment } from '../judgment/judgment';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import { intersectSelectors } from '../judgment/intersectSelectors';
import { bindMaterialSelector } from '../judgment/checkSelector';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import { getKnownCardName } from '../state/cardProperties';
import type { CardNameResolver } from './activationConditions';
import { activationConditionMessages, activationContractMessages as messages }
  from './historyMessages';
import { checkDistinctNames } from './activationDistinctNames';
import { checkProcessGroup } from './activationProcessGroup';
import { tryResolutionOptions } from './activationChoicePlan';
import { checkProcess, checkUnrestrictedProcess,
  countFreeMonsterZones, verdictFor, type ProcessContext, type ResolvedProcess }
  from './activationProcessFacts';
import { combine, evaluateConditions, type Verdict } from './evaluateConditions';
import { isEvaluatorAtLeast, type ClauseOutcome } from './history';
import type { ChainLink } from './chain';
import { getActivationSource, getRespondedLink } from './responseBinding';

interface ContractContext {
  effect: EffectDefinition;
  before: ProcessContext;
  after?: GameState;
  clauses?: readonly ClauseOutcome[];
}

function getClause(context: ContractContext, key: string) {
  return context.clauses?.find(row => row.clauseKey === key && row.status === 'applied'
    && (!row.effect
      || findEffectDefinition(context.before.catalog, row.effect) === context.effect));
}

function getBinding(context: ContractContext, binding: ActivationBinding) {
  const clause = getClause(context, binding.clauseKey);
  if (binding.kind === 'payment') {
    return clause?.operations.flatMap(operation => operation.kind === 'move'
      && operation.cause === 'cost' ? [operation.card.instanceId] : []) ?? [];
  }
  const choice = clause?.choices.find(choice => choice.choiceKey === binding.choiceKey);
  return choice?.kind === 'targets' ? choice.cards : [];
}

/** 発動時の選択を反映し、取り決めと解決時の選択肢の照合に使う処理を返す。 */
export function getResolutionProcess(context: ContractContext, key: string):
  ResolvedProcess | undefined {
  const { effect } = context;
  const clause = findResolutionClause(effect, key);
  if (!clause) return;
  const { action } = clause;
  if (action.kind === 'draw' || action.kind === 'banishTop') {
    return { kind: 'deckTop', clauseKey: key, action };
  }
  if (!('selector' in action)) return;
  const subjects = listProcessSubjects(effect, clause);
  if (subjects.length > 1 || (clause.subjectChoice && !subjects.length)) return;
  const choice = subjects[0];
  if (choice && !('minimum' in choice)) return;
  const isRecorded = choice?.phase === 'activation';
  const selected = isRecorded && getClause(context, choice.clauseKey)
    ?.choices.find(row => row.choiceKey === choice.key);
  const selectedCards = selected && 'cards' in selected ? selected.cards : [];
  const origin = choice && effect.clauses.find(row => row.key === choice.clauseKey);
  const first = origin ? effect.clauses.indexOf(origin) : -1;
  const sharesBoard = origin?.phase === 'resolution' && (origin === clause
    || effect.clauses.slice(first, effect.clauses.indexOf(clause)).every(row =>
      row.capability === 'supported' && row.action.kind === 'choose'));
  return { kind: 'cards', action, selection: intersectSelectors(action.selector,
    sharesBoard ? choice?.selector : undefined), minimum: choice?.minimum ?? 1,
    maximum: choice?.phase === 'resolution' ? choice.maximum : undefined,
    bound: isRecorded && context.clauses ? selectedCards : undefined, clauseKey: key,
    choiceId: choice && JSON.stringify([choice.clauseKey, choice.key]),
    resolutionChoice: choice?.phase === 'resolution' ? choice.selector : undefined,
    materials: action.kind === 'summon' && action.materials
      ? getProcessMaterials(context, clause, action.materials.choiceKey) : undefined };
}

function getProcessMaterials(context: ContractContext,
  entry: Extract<EffectClause, { capability: 'supported' }>, key: string) {
  const [choice] = listProcessSubjects(context.effect, entry, key);
  if (!choice || !('minimum' in choice)) return;
  const selected = getClause(context, choice.clauseKey)?.choices.find(row => row.choiceKey === key);
  return { ...choice, selector: bindMaterialSelector(choice.selector, entry, choice.key),
    bound: selected && 'cards' in selected ? selected.cards : undefined,
    choiceId: JSON.stringify([choice.clauseKey, choice.key]) };
}

const deferred = { kind: 'undecidable', cause: 'unsupported' } as const;

function evaluateRequirement(requirement: ActivationRequirement, context: ContractContext,
  inheritedTiming: NonNullable<ActivationRequirement['at']> = 'beforeCosts'): Verdict {
  const { before, after, effect, clauses } = context;
  const timing = requirement.at ?? inheritedTiming;
  const state = timing === 'afterCosts' ? after : before.state;
  if (requirement.kind === 'processGroup' || requirement.kind === 'distinctProcesses') {
    const processes = requirement.clauseKeys.map(key => getResolutionProcess(context, key));
    if (!processes.every((row): row is ResolvedProcess => !!row)) return deferred;
    const order = requirement.kind === 'processGroup' ? requirement.order : 'distinct';
    return checkProcessGroup(state && { ...before, state }, processes, order);
  }
  if (!state) return deferred;
  const facts = { ...before, state };
  const evaluate = (row: ActivationRequirement) => evaluateRequirement(row, context, timing);
  switch (requirement.kind) {
    case 'all':
    case 'any':
      return combine(requirement.kind, requirement.requirements.map(evaluate), state);
    case 'if': {
      const test = evaluate(requirement.test);
      if (test.kind === 'satisfied') return evaluate(requirement.then);
      if (test.kind === 'disproved') return evaluate(requirement.otherwise);
      const yes = evaluate(requirement.then), no = evaluate(requirement.otherwise);
      if (yes.kind === no.kind && yes.kind !== 'undecidable') return yes;
      return matchesRecord(yes, no) ? yes : test;
    }
    case 'option': {
      if (!clauses) return deferred;
      const option = getClause(context, requirement.clauseKey)?.choices.find(choice =>
        choice.kind === 'option' && choice.choiceKey === requirement.choiceKey);
      if (option?.kind !== 'option') return verdictFor(false);
      return Object.hasOwn(requirement.options, option.optionKey)
        ? evaluate(requirement.options[option.optionKey]) : deferred;
    }
    case 'condition':
      return evaluateConditions(state, facts.catalog, effect, facts.link.actor, facts.link.source,
        facts.evaluator, facts, [requirement.condition]);
    case 'none': return verdictFor(true);
    case 'unsupported': return { ...deferred, reason: requirement.reason };
    default: return evaluateProcessRequirement(requirement, facts, context);
  }
}

type ProcessRequirement = Extract<ActivationRequirement, { kind: 'process' | 'unrestricted'
  | 'freeMonsterZones' | 'distinctNames' }>;

function evaluateProcessRequirement(requirement: ProcessRequirement,
  facts: ProcessContext, context: ContractContext): Verdict {
  switch (requirement.kind) {
    case 'freeMonsterZones':
      return verdictFor(countFreeMonsterZones(facts, requirement.side) >= requirement.minimum);
    case 'distinctNames': {
      const { minimum } = requirement;
      if (typeof minimum === 'number') return checkDistinctNames(facts, requirement.selector,
        minimum);
      if (!context.clauses) return deferred;
      return checkDistinctNames(facts, requirement.selector, getBinding(context, minimum).length);
    }
    case 'unrestricted': {
      const process = getResolutionProcess(context, requirement.clauseKey);
      return process?.kind === 'cards' ? checkUnrestrictedProcess(facts, process) : deferred;
    }
    case 'process': {
      const process = getResolutionProcess(context, requirement.clauseKey);
      const { binding } = requirement;
      if (!process) return deferred;
      if (binding?.kind === 'unbound' && process.kind === 'cards') {
        return checkProcess(facts, { ...process, bound: undefined });
      }
      if (binding && (!context.clauses || binding.kind === 'unbound')) return deferred;
      return checkProcess(facts, process, binding && getBinding(context, binding));
    }
  }
}

/** 解決時に選ぶ召喚方法のどれかが成立するなら、不発にはできない。 */
export function canPerformMandatorySummon(context: ProcessContext, entry: EffectClause) {
  const { effect } = context;
  const choiceKey = entry.whenOption?.choiceKey;
  return effect.clauses.some(row => {
    if (row !== entry && (!choiceKey || row.whenOption?.choiceKey !== choiceKey)) return false;
    if (row.phase !== 'resolution' || !row.isMandatory || row.capability !== 'supported'
      || row.action.kind !== 'summon') return false;
    const process = getResolutionProcess({ effect, before: context }, row.key);
    return process && tryResolutionOptions(context, facts =>
      checkProcess(facts, process)).kind === 'satisfied';
  });
}

/** 前提を適用した盤面と、選択・支払いを照合した仮の盤面を使い分ける。 */
export function judgeActivationContract(state: GameState, effect: EffectDefinition | undefined,
  link: ChainLink | undefined, catalog: Catalog, evaluator: string,
  tentative?: { state: GameState; clauses: readonly ClauseOutcome[] },
  getName?: CardNameResolver, search?: ResponseSearch): Judgment | undefined {
  const contract = effect?.activationContract;
  if (!link || !effect || contract?.obligation !== 'optional'
    || !isEvaluatorAtLeast(evaluator, '7')) return;
  const triggerSource = getActivationSource(state, getRespondedLink(state, link)) ?? null;
  const context: ContractContext = { effect,
    before: { state, effect, catalog, link, evaluator, triggerSource, search },
    after: tentative?.state, clauses: tentative?.clauses };
  if (tentative) {
    const applied = effect.clauses.filter(row => row.phase === 'activation')
      .flatMap(row => getClause(context, row.key) ?? []);
    context.before.activationClauses = applied;
    const choices = applied.flatMap(row => row.choices);
    const names = choices.flatMap(choice => choice.kind === 'declareName' ? [choice.konamiId] : []);
    if (new Set(names).size === 1) context.before.declaredName = names[0];
  }
  const result = tryResolutionOptions(context.before, before =>
    evaluateRequirement(contract.requirement, { ...context, before }));
  if (result.kind === 'satisfied' || (!tentative && result.kind !== 'disproved')) return;
  const path = ['lifecycle', 'link', 'effect', 'activationContract', 'requirement'];
  const nodeId = link.committedAt;
  const name = getName?.({ kind: 'known', konamiId: effect.konamiId })
    ?? getKnownCardName(catalog, effect.konamiId) ?? String(effect.konamiId);
  const judgment = { origin: 'recomputed', scope: 'condition', evidenceIds: contract.evidenceIds,
  } as const;
  if (result.kind === 'disproved') {
    return { ...judgment, status: '条件を満たさない', finding: {
      code: 'activation-applicability-unmet', nodeId, path, reason: messages.unmet(name) } };
  }
  if (result.cause === 'fact') {
    const finding = nameDiagnosticCard(result.finding, state, catalog, getName);
    return { ...judgment, status: '情報不足',
      finding: { ...finding, path: [...path, ...finding.path], nodeId } };
  }
  return { ...judgment, status: '自動判定未対応', finding: {
    code: 'activation-applicability-unsupported', nodeId, path,
    reason: result.cause === 'unsupported' && result.sourceText
      ? activationConditionMessages.unreadSource(name, result.sourceText)
      : messages.unsupported(name, result.cause === 'unsupported' ? result.reason : undefined),
  } };
}
