import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import { findEffectDefinition } from '../operations/effectPlacement';
import { failUnknownFact, type OperationFailure }
  from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import { checkBindingReferences } from './bindingReferences';
import { checkChoiceShape, checkQuantity } from './bindActions';
import { materialRuleVersion } from './materialCleanup';
import type { ClauseOutcome, ExecutableNode } from './history';
import { describeActivation, describeBinding, failNode } from './historyMessages';
import type { ActivationChoices, LinkResolution, RecordedChoice } from './chain';
import { canRecordFailure, getDeckRemoval, readClausePrerequisite } from './searchResults';
import { checkSetActivation } from './finishLifecycle';
import { judgeActivationConditions, type CardNameResolver } from './activationConditions';
import { checkPermissionConditions } from './permissionConditions';
import { bindPermissionSource, checkGrantSource } from './checkSource';
import { getRespondedLink, matchActivationTiming, matchesResponseFieldSource }
  from './responseBinding';

const phases = { activate: 'activation', resolve: 'resolution', procedure: 'procedure',
  endTurn: 'turnEnd', pass: null, closeChain: 'chainClose' } as const;

interface Progress {
  activation: readonly ActivationChoices[];
  removals: Map<string, NonNullable<ReturnType<typeof getDeckRemoval>>>;
  dependencies: Map<string, ClauseOutcome['operations']>;
  seen: Set<string>;
  lastIndex: number;
  applied: Set<string>;
  choices: RecordedChoice[];
}

function isLegacyReplay(node: ExecutableNode, intent: 'commit' | 'replay') {
  return intent === 'replay' && node.versions.evaluator === '1';
}

/** 同じ効果の別リンクや別の効果の選択を混ぜずに、この手で扱う節を用意する。 */
export function startBinding(state: GameState, node: ExecutableNode, catalog: Catalog,
  intent: 'commit' | 'replay' = 'replay', getName?: CardNameResolver) {
  const point = node.lifecycle;
  const pending = point.kind === 'resolve'
    ? state.chain?.links.find(entry => entry.link.id === point.linkId) : undefined;
  const link = point.kind === 'activate' ? point.link : pending?.link;
  const auxiliary = pending?.auxiliaryEffects
    ?? pending?.activationChoices?.flatMap(entry => entry.effect ?? []) ?? [];
  const grant = link?.handActivationPermission;
  const permissionLink = bindPermissionSource(state, link, pending?.permissionSource);
  const refs = [...(grant ? [grant.effect] : []), ...auxiliary, ...node.versions.definitions,
    ...node.clauses.flatMap(c => c.effect ?? [])];
  const definitions = new Set(refs.map(ref => findEffectDefinition(catalog, ref)));
  const procedures = [...definitions].filter(def => point.kind === 'procedure'
    && def?.timing.opportunity === 'procedure');
  const implicitProcedure = procedures.length === 1 ? procedures[0] : undefined;
  const main = link ? findEffectDefinition(catalog, link.effect) : implicitProcedure;
  const groups = new Map<EffectDefinition, Progress>();
  for (const def of [main, ...definitions]) {
    if (!def || (def !== main && !procedures.includes(def)
      && def.timing.opportunity !== 'continuous')) continue;
    const activation = pending?.activationChoices?.filter(entry =>
      (entry.effect ? findEffectDefinition(catalog, entry.effect) : main) === def) ?? [];
    const applied = new Set(def === main ? pending?.appliedActivationClauses : []);
    for (const entry of activation) {
      if (entry.effect) applied.add(entry.clauseKey);
    }
    groups.set(def, { activation, removals: new Map(), dependencies: new Map(),
      seen: new Set(), lastIndex: -1, applied,
      choices: activation.flatMap(entry => entry.choices) });
  }
  const references = checkBindingReferences(node, catalog, link, auxiliary);
  const respondedLink = getRespondedLink(state, link);
  return { link, permissionLink, respondedLink, main, groups, references, phase: phases[point.kind],
    conditions: judgeActivationConditions(state, catalog, node, main, respondedLink, getName),
    isLegacyReplay: isLegacyReplay(node, intent),
    activationTiming: matchActivationTiming(state, main),
    hasOrderedTrigger: state.pendingTriggers.length > 0 };
}

type Binding = ReturnType<typeof startBinding>;

/** 発動条件の評価とは別に、記録された機会と発動元を照合する。 */
export function checkTiming(state: GameState, node: ExecutableNode, binding: Binding,
  catalog: Catalog, intent: 'commit' | 'replay') {
  const { main, link } = binding;
  const isLegacy = isLegacyReplay(node, intent);
  if (binding.phase === 'activation' && link?.effect.domain === 'granted') {
    const issue = checkGrantSource(state, link, catalog, main);
    if (issue) return issue;
  }
  const source = link?.effect.domain === 'granted' ? link.grantSource ?? link.source : link?.source;
  const identity = source && state.cards.find(card => card.instanceId === source.instanceId)
    ?.identity;
  if (binding.phase === 'activation' && !link?.effect.kind && source && identity?.kind === 'known'
    && identity.konamiId !== link?.effect.konamiId) {
    return failNode('source-mismatch', node.id, ['lifecycle', 'link'], source.instanceId);
  }
  if (binding.phase === 'procedure') {
    const invalid = [...binding.groups.keys()].some(def => def.timing.opportunity === 'procedure'
      && !def.timing.phases.includes(node.phase));
    if (invalid) return failNode('effect-timing-invalid', node.id, ['lifecycle']);
    return;
  }
  const eligibility = !isLegacy || link?.handActivationPermission
    ? checkSetActivation(state, node, catalog) : undefined;
  if (eligibility && (!link?.handActivationPermission || eligibility.status !== '情報不足')) {
    return eligibility;
  }
  const conditions = checkPermissionConditions(state, node, binding.permissionLink, catalog);
  if (conditions?.status === '条件を満たさない') return conditions;
  const permission = eligibility ?? conditions;
  if (!main || binding.phase !== 'activation') return permission;
  // 旧版の open は、リンクのない応答の機会も含んでいた。
  const isLegacyOpen = isLegacy && main.timing.opportunity === 'open'
    && !!state.window && state.window.kind !== 'link' && !state.chain;
  const invalid = !main.timing.phases.includes(node.phase)
    || (binding.activationTiming === 'unavailable' && !isLegacyOpen);
  if (invalid) return failNode('effect-timing-invalid', node.id, ['lifecycle']);
  const requiredSource = main.timing.responseFieldSource;
  if (requiredSource && !matchesResponseFieldSource(state, requiredSource, binding.respondedLink)) {
    return failNode('response-source-invalid', node.id, ['lifecycle', 'respondsTo']);
  }
  if (source && identity?.kind !== 'known') {
    const issue = failUnknownFact(source.instanceId, 'konamiIds', ['lifecycle', 'link']);
    return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: node.id } };
  }
  return permission;
}

/** 節が指す版とキーを照合し、選択肢や先行する節に応じて適用可否を決める。 */
export function bindOutcome(node: ExecutableNode, index: number,
  binding: Binding, def: EffectDefinition | undefined, entry: EffectClause | undefined,
  cleanup: ReadonlySet<ClauseOutcome['operations'][number]>, resolution?: LinkResolution):
  OperationFailure | undefined {
  const clause = node.clauses[index];
  const key = clause.clauseKey;
  const at = ['clauses', index];
  const fail = (code: Parameters<typeof failNode>[0]) => failNode(code, node.id, at, key, key);
  if (!def) {
    const isNormalSummon = binding.phase === 'procedure' && !binding.main && !clause.effect
      && clause.operations.length === 1 && clause.operations[0].kind === 'summon'
      && clause.operations[0].method === 'normal';
    if (!binding.references.missing && binding.groups.size && !isNormalSummon) {
      return fail('clause-unbound');
    }
    return;
  }
  const group = binding.groups.get(def);
  if (!entry || !group) return fail('clause-unbound');
  if (group.seen.has(key)) return fail('clause-repeated');
  const position = def.clauses.indexOf(entry);
  if (position < group.lastIndex) return fail('clause-outcome-invalid');
  group.lastIndex = position;
  group.seen.add(key);
  const { whenOption, requiresApplied } = entry;
  const action = entry.capability === 'supported' ? entry.action : undefined;
  const dependency = readClausePrerequisite(entry, group.applied,
    requiresApplied ? group.removals.get(requiresApplied) : undefined);
  const { followup: search, enabled: priorApplied } = dependency;
  const removal = binding.isLegacyReplay ? undefined : getDeckRemoval(clause);
  const options = [...group.choices, ...clause.choices].filter(choice =>
    choice.kind === 'option' && choice.choiceKey === whenOption?.choiceKey);
  const negated = resolution && resolution !== 'normal';
  if (whenOption && priorApplied && !negated && options.length !== 1) {
    return fail('clause-choice-invalid');
  }
  const enabled = priorApplied && (!whenOption || options.some(choice =>
    choice.kind === 'option' && choice.optionKey === whenOption.optionKey));
  if (!enabled && clause.status !== 'skipped') return fail('clause-outcome-invalid');
  if (clause.status === 'skipped' && enabled && entry.isMandatory
    && (!resolution || resolution === 'normal')) return fail('clause-outcome-invalid');
  if (clause.status === 'failed' && enabled && !canRecordFailure(entry, binding.isLegacyReplay)) {
    return fail('clause-outcome-invalid');
  }
  const result = checkChoiceShape(entry, clause);
  if (typeof result === 'object') return { ...fail('clause-choice-invalid'), ...result };
  if (result === 'quantity') return fail('clause-quantity-invalid');
  if (result === 'choice') return fail('clause-choice-invalid');
  if (clause.status !== 'skipped') {
    const bound = cleanup.size ? { ...clause, operations: clause.operations.filter(op =>
      !cleanup.has(op)) } : clause;
    const count = checkQuantity(action, bound, entry.subjectChoice, group.choices, search,
      !!removal, Number(node.versions.evaluator) >= materialRuleVersion);
    if (count === 'outcome') return fail('clause-outcome-invalid');
    if (count === 'quantity') return fail('clause-quantity-invalid');
    if (count === 'choice') return fail('clause-choice-invalid');
    if (count) return fail('clause-operation-invalid');
  }
  if (removal) group.removals.set(key, removal);
  if (clause.status === 'applied') group.applied.add(key);
  if (clause.status === 'applied' || removal) group.choices.push(...clause.choices);
}

/** 復号済みの限定された定義すべてについて、省略された必須の節を調べる。 */
export function checkCompleteness(binding: Binding, node: ExecutableNode) {
  for (const [def, group] of binding.groups) {
    const missing = def.clauses.find(entry => entry.isMandatory && entry.phase === binding.phase
      && !group.seen.has(entry.key));
    if (missing) return failNode('clause-missing', node.id, ['clauses'], missing.key, missing.key);
  }
}

/** 操作や選択で発生した診断を、入力した手順の位置に戻す。 */
export function locateFailure(failure: OperationFailure, node: ExecutableNode,
  clause: ClauseOutcome, path: Diagnostic['path']) {
  return { ...failure, diagnostic: { ...failure.diagnostic, nodeId: node.id,
    clauseKey: clause.clauseKey, path: [...path, ...failure.diagnostic.path] } };
}

/** この段階で照合した範囲についてのみ再判定を返す。 */
export function judgeBinding(node: ExecutableNode, binding: Binding, catalog: Catalog,
  operationJudgment?: Judgment): Judgment | undefined {
  const { main, link } = binding;
  if (binding.references.missing) return binding.references.missing;
  if (operationJudgment) return operationJudgment;
  const definitions = [...binding.groups.keys()];
  const grant = link?.handActivationPermission;
  const permission = grant && findEffectDefinition(catalog, grant.effect);
  const checkedMain = binding.conditions !== undefined ? main : undefined;
  const hasUnverifiedCondition = definitions.some(def =>
    def !== permission && def !== checkedMain && def.conditions.length)
    || node.premises.some(premise => premise.requiredConditions?.length);
  const isProcedure = node.lifecycle.kind === 'procedure';
  const isActivation = node.lifecycle.kind === 'activate';
  const hasUnverifiedTiming = binding.activationTiming === 'unconfirmed';
  const hasTargets = node.clauses.some(clause => clause.choices.some(c => c.kind === 'targets'));
  if (((isProcedure || isActivation) && hasUnverifiedCondition)
    || (isActivation && (!main || hasUnverifiedTiming || hasTargets))) {
    const evidenceIds = [...new Set(definitions.flatMap(def => def.evidenceIds))];
    return { ...describeActivation(node.id, isProcedure), evidenceIds };
  }
  if (node.lifecycle.kind === 'pass' || node.lifecycle.kind === 'closeChain') return;
  if (!main && !link && !binding.groups.size) return;
  for (const [index, clause] of node.clauses.entries()) {
    const definition = clause.effect
      ? findEffectDefinition(catalog, clause.effect) : main;
    const entry = definition?.clauses.find(entry => entry.key === clause.clauseKey);
    if (!entry || clause.status === 'skipped') continue;
    if (entry.capability === 'unsupported'
      || (clause.status === 'failed' && entry.action.kind !== 'checkPresence')) {
      const { status, diagnostic } = failNode('binding-unsupported', node.id, ['clauses', index],
        clause.clauseKey, clause.clauseKey);
      return { status, origin: 'recomputed', scope: 'clause', finding: diagnostic,
        evidenceIds: [entry.evidenceId] };
    }
  }
  const evidence = definitions.flatMap(definition => [...definition.evidenceIds,
    ...definition.clauses.filter(entry => binding.groups.get(definition)?.seen.has(entry.key))
      .map(entry => entry.evidenceId)]);
  return describeBinding(node.id, [...new Set(evidence)]);
}
