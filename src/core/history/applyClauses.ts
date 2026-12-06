import { prepareRecordedOperands } from './applyPremises';
import { bindFieldEntries, checkRestrictionSource, finishFieldEntries, type SharedFieldPins }
  from './bindFieldEntries';
import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import { judgeFieldEntries, type FieldEntryContext }
  from '../operations/fieldEntry';
import { checkChainCleanup } from './finishLifecycle';
import type { CardNameResolver } from './activationConditions';
import type { Judgment } from '../judgment/judgment';
import { bindOutcome, checkCompleteness, checkTiming, judgeBinding, locateFailure, startBinding }
  from './bindClauses';
import { checkRestrictions } from '../operations/restrictions';
import { checkDeclarations } from './declarationRules';
import { checkPlayerDescription } from '../manual/playerDescribed';
import { recordManualProcessing } from '../manual/recordManualProcessing';
import { applyUsageRules } from './usageRules';
import { checkOpeningReservations, checkReservedCost } from '../operations/moveRules';
import { checkChoiceInstances, checkChoiceSelectors } from './selectedCard';
import { checkActionSelector } from './bindActions';
import { checkBoundOperations, prepareClauseChoices, type ObserveChoice }
  from './activationTargets';
import { applyOperation, checkRemainingMaterials, describeReplacement }
  from '../operations/applyOperations';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import type { ActivationChoices, ChainLink, LinkResolution, RecordedChoice } from './chain';
import { usesResponseRules, type ClauseOutcome, type ExecutableNode } from './history';
import { describeAppliedClause, failNode, matchesNegationReason } from './historyMessages';
import { getActivationSource, matchesPresence } from './responseBinding';
import { getConfirmedSetViewer } from './searchResults';
import { getRuleCleanup } from './materialCleanup';
import { getClauseBinding } from './bindingReferences';
import { observeOperationReferences, observeRecordedReferences }
  from '../state/recordedReferenceUses';

function checkClause(node: ExecutableNode, index: number,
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

function applyClauseOperations(state: GameState, node: ExecutableNode, index: number,
  catalog: Catalog, entry: EffectClause | undefined, before: GameState['cards'],
  entries: FieldEntryContext | undefined, moves: ClauseOutcome['operations'],
  binding: ReturnType<typeof startBinding>, cleanup: ReturnType<typeof getRuleCleanup>,
  origins?: readonly RecordedChoice[], link?: ChainLink, declaredName?: number) {
  const clause = node.clauses[index];
  const respondedLink = link && binding.respondedLink;
  const missing = checkChoiceInstances(state, clause, node, index);
  if (missing) return missing;
  if (!matchesPresence(state, clause, entry, link, respondedLink, node.id,
    node.versions.evaluator)) {
    return failNode('clause-outcome-invalid', node.id, ['clauses', index],
      clause.clauseKey, clause.clauseKey);
  }
  const triggerSource = getActivationSource(state, respondedLink) ?? null;
  const selected = entry && checkChoiceSelectors(state, entry, node, index, catalog,
    link?.source, declaredName, triggerSource, undefined, origins);
  if (selected?.failure) return selected.failure;
  let judgment = selected?.judgment;
  for (const [offset, operation] of clause.operations.entries()) {
    const path = ['clauses', index, 'operations', offset];
    observeOperationReferences(state, operation, path);
    if (usesResponseRules(node.versions.evaluator)) {
      const confirmed = prepareRecordedOperands(state, node, index, offset, catalog);
      if (!confirmed.ok) return locateFailure(confirmed, node, clause, path);
      Object.assign(state, confirmed.value);
    }
    const reserved = checkReservedCost(state, operation, binding.link, node.versions.evaluator,
      node.actor);
    if (reserved) return locateFailure(reserved, node, clause, path);
    if (entry?.capability === 'supported' && !cleanup.has(operation)) {
      const issue = checkActionSelector(state, entry.action, operation, catalog, node.actor, link,
        declaredName, triggerSource, usesResponseRules(node.versions.evaluator),
        node.versions.evaluator);
      if (issue) return locateFailure(issue, node, clause, path);
    }
    const mismatch = checkRestrictionSource(state, operation, clause, link, node, path);
    if (mismatch) return mismatch;
    const action = entry?.capability === 'supported' ? entry.action : undefined;
    const grantsSetTurnActivation = action?.kind === 'move' && action.reason === 'place'
      && action.cause === 'effect' && action.grantsSetTurnActivation;
    const frame = { actor: node.actor, nodeId: node.id, phase: clause.phase, path,
      grantsSetTurnActivation, evaluator: node.versions.evaluator,
      confirmedViewer: getConfirmedSetViewer(operation, moves, node.versions.evaluator) };
    const failure = applyOperation(state, operation, catalog, link, frame, before,
      !!entries, entries);
    if (failure) return locateFailure(failure, node, clause, path);
    if (operation.kind === 'reveal') observeRecordedReferences(state, operation, path);
    if (operation.kind === 'move' && operation.replacedBy) {
      judgment = describeReplacement(operation, node.id, path);
      judgment.finding.clauseKey = clause.clauseKey;
    }
  }
  return { ok: true, judgment } as const;
}

function prepareClauses(state: GameState, node: ExecutableNode, catalog: Catalog,
  resolution: LinkResolution | undefined, intent: 'commit' | 'replay', getName?: CardNameResolver) {
  const binding = startBinding(state, node, catalog, intent, getName);
  const invalid = checkPlayerDescription(state, node, catalog, binding.link)
    ?? binding.references.invalid
    ?? (node.lifecycle.kind === 'closeChain' ? checkChainCleanup(state, node) : undefined);
  if (invalid) return invalid;
  const prepared = [];
  let unverified: Judgment | undefined = binding.conditions?.kind === 'undecidable'
    ? binding.conditions.judgment : undefined;
  for (const [index, clause] of node.clauses.entries()) {
    const { definition, entry, link } = getClauseBinding(clause, binding, catalog);
    const cleanup = getRuleCleanup(node, index, entry);
    const failure = checkClause(node, index, definition, entry, binding.phase, resolution)
      ?? bindOutcome(node, index, binding, definition, entry, cleanup, resolution);
    if (failure) return failure;
    const reserved = checkOpeningReservations(state, clause.operations, binding.link,
      node.versions.evaluator, node.actor);
    if (reserved) return locateFailure(reserved, node, clause, ['clauses', index, 'operations']);
    const group = definition && binding.groups.get(definition);
    const activation = group?.activation;
    const moves = entry?.requiresApplied
      ? group?.dependencies.get(entry.requiresApplied) ?? [] : [];
    if (entry && definition) {
      const issue = checkBoundOperations(node, index, catalog, definition, entry,
        link && binding.respondedLink, activation, moves, cleanup);
      if (issue && issue.status !== '情報不足') return issue;
      if (issue) {
        unverified ??= { status: issue.status, origin: 'recomputed', scope: 'clause',
          finding: issue.diagnostic, evidenceIds: [entry.evidenceId] };
      }
    }
    if (group && clause.status === 'applied') {
      group.dependencies.set(clause.clauseKey, [...moves, ...clause.operations]);
    }
    const suppliesPrerequisite = definition && definition !== binding.main
      && definition.clauses.some(candidate => candidate.requiresApplied === clause.clauseKey);
    const names = group?.choices.filter(choice => choice.kind === 'declareName');
    const declaredName = names?.length === 1 ? names[0].konamiId : undefined;
    prepared.push({ index, clause, entry, link, suppliesPrerequisite, declaredName,
      moves, cleanup });
  }
  const issue = checkCompleteness(binding, node)
    ?? checkTiming(state, node, binding, catalog, intent);
  if (issue && (!binding.permissionLink
    || (issue.status !== '情報不足' && issue.status !== '自動判定未対応'))) return issue;
  if (issue?.status === '自動判定未対応') {
    unverified ??= { status: issue.status, origin: 'recomputed', scope: 'condition',
      finding: issue.diagnostic,
      evidenceIds: findEffectDefinition(catalog, binding.permissionLink!.effect)!.evidenceIds };
  }
  return { ok: true, prepared, binding, unverified, permission: issue } as const;
}

function checkOpenActivation(state: GameState, node: ExecutableNode, catalog: Catalog) {
  if (node.lifecycle.kind === 'activate' && (!node.lifecycle.respondsTo
    || !usesResponseRules(node.versions.evaluator))) {
    const blocked = checkRestrictions(state, catalog, node.actor, node.lifecycle.link.source,
      'activate', node.versions.evaluator);
    if (blocked) return { ...blocked, diagnostic: { ...blocked.diagnostic, nodeId: node.id,
      path: ['lifecycle', 'link', 'source', ...blocked.diagnostic.path] } };
  }
}

/** 各節の選択と操作は直前の盤面で照合し、素材の移動は一手全体で確認する。 */
export function applyClauses(state: GameState, node: ExecutableNode, catalog: Catalog,
  resolution: LinkResolution | undefined, evaluation: 'commit' | 'replay' | 'rejudge' = 'replay',
  shared?: SharedFieldPins, getName?: CardNameResolver, observe?: ObserveChoice) {
  const intent = evaluation === 'rejudge' ? 'commit' : evaluation;
  const plan = prepareClauses(state, node, catalog, resolution, intent, getName);
  if (!plan.ok) return plan;
  const { prepared, binding, unverified } = plan;
  const declarations = checkDeclarations(state, node, prepared, catalog);
  if (declarations && declarations.status !== '情報不足') return declarations;
  if (binding.conditions?.kind === 'disproved') return binding.conditions.failure;
  const usage = applyUsageRules(state, node, catalog, [...binding.groups.keys()], binding.main,
    binding.link, resolution, binding.permissionLink);
  if (usage) return usage;
  const before = state.cards;
  const entries = bindFieldEntries(node, catalog, binding, prepared, intent, shared);
  if (entries && 'ok' in entries) return entries;
  const restricted = checkOpenActivation(state, node, catalog);
  if (restricted) return restricted;
  const recorded = [...node.clauses];
  node = { ...node, clauses: recorded };
  const activationChoices: ActivationChoices[] = [];
  let judgment: Judgment | undefined;
  for (const row of prepared) {
    const { index, entry, link, suppliesPrerequisite, declaredName, moves } = row;
    const choices = prepareClauseChoices(state, node, index, catalog, entry, suppliesPrerequisite,
      activationChoices, recorded, link?.source, declaredName,
      getActivationSource(state, link && binding.respondedLink) ?? null,
      evaluation, observe);
    if (!choices.ok) return choices;
    const applied = applyClauseOperations(state, node, index, catalog, entry, before,
      entries, moves, binding, row.cleanup, choices.origins, link, declaredName);
    if (!applied.ok) return applied;
    judgment ??= choices.judgment ?? applied.judgment;
  }
  delete state.boundChoiceInstances;
  const saved = finishFieldEntries(state, before, catalog, node, intent, entries);
  if (!saved.ok) return saved;
  const invalid = checkRemainingMaterials(state, [], node.id, node.versions.evaluator)
    ?? declarations;
  if (invalid) return invalid;
  if (plan.permission?.status === '情報不足') return plan.permission;
  const committed = recordManualProcessing(state, saved.node, catalog, prepared, binding.main,
    binding.link, plan.permission, evaluation === 'rejudge');
  if (!committed.ok) return committed;
  const missing = binding.references.missing;
  if (intent === 'commit' && missing && (node.processing.mode === 'manual'
    || prepared.some(({ clause, entry }) => !entry && clause.status !== 'skipped'
      && ['activation', 'resolution', 'procedure'].includes(clause.phase)))) {
    return { ok: false, status: missing.status, diagnostic: missing.finding } as const;
  }
  judgment ??= entries && judgeFieldEntries(entries, node.id, catalog);
  judgment = committed.judgment ?? judgeBinding(node, binding, catalog, unverified ?? judgment);
  const clauses = node.clauses.map(clause => clause.status === 'applied' && !clause.reason?.trim()
    ? { ...clause, reason: describeAppliedClause(clause.clauseKey) } : clause);
  return { ...committed, value: state, clauses, activationChoices,
    permissionSource: binding.permissionLink?.source,
    ...(judgment && { judgment }) } as const;
}
