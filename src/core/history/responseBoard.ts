import { RESPONSE_SEARCH_LIMIT, takeSearchStep, type ResponseSearch } from './responseSearch';
import type { Catalog, EffectClause, EffectDefinition }
  from '../catalog/definitions';
import type { Diagnostic } from '../judgment/judgment';
import type { OperationFailure } from '../operations/operationMessages';
import { applyOperations } from '../operations/applyOperations';
import type { GameState } from '../state/gameState';
import { isField, matchesLocation } from '../state/locations';
import { checkActivationConditions, isCardActivation } from './activationConditions';
import type { ChainLink, ResponseWindow } from './chain';
import { checkResponseWindow } from './checkResponseWindow';
import { checkHandActivationPermission, findUnboundSource } from './checkSource';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome } from './history';
import { failNode } from './historyMessages';
import type { ResponseTrialChoices } from './responseClauses';
import { prepareResponses, tryResponse } from './responseTrials';
import { failResponse } from './responseMessages';
import { checkActivationTiming, createActivationTimingContext, getActivationSource,
  getRespondedLink, matchActivationTiming }
  from './responseBinding';
import { checkFixedHandPlacement } from './handActivationPlacement';
import { checkTrapHandMethod } from './trapHandMethod';
import { findMissingRequiredTarget } from './responseTargets';
import { checkSharedUsageLimit } from './usageRules';
import { checkActivationCopyFacts } from './activationCopyFacts';
import { judgeActivationContract } from './activationContract';

type RefusalStage = 'window' | 'timing' | 'source' | 'conditions' | 'cost' | 'commit';
type TrialFailure = { ok: false; kind: 'cannot' | 'undecidable'; diagnostic: Diagnostic;
  missingFacts: Diagnostic[]; isSourceIndependent?: boolean };
/** 成立した発動記録、または不成立の診断と不足した情報。 */
export type TrialResult = TrialFailure | { ok: true; clauses: ClauseOutcome[] };

function isUnconditional(entry: EffectClause) {
  return entry.isMandatory && !entry.whenOption && entry.requiresApplied === undefined
    && entry.subjectChoice === undefined;
}

// 許可した診断と検査箇所の組だけを確定した不成立とする。
function isDefiniteRefusal(code: string, stage: RefusalStage, link: ChainLink,
  rows: readonly EffectClause[], trial?: ResponseTrialChoices) {
  const entry = trial?.entry;
  switch (code) {
    case 'window-mismatch':
    case 'trigger-order-invalid':
    case 'invalid-link-window':
    case 'duel-ended': return stage === 'window';
    case 'effect-timing-invalid':
    case 'trap-hand-method-excluded':
    case 'hand-activation-placement':
    case 'response-source-invalid': return stage === 'timing';
    case 'response-originals-refused':
    case 'usage-limit-reached': return stage === 'commit';
    case 'activation-condition-unmet': return stage === 'conditions';
    case 'activation-target-missing': return stage === 'conditions';
    case 'activation-applicability-unmet': return stage === 'conditions'
      || (stage === 'commit' && trial?.bindings.size === 0);
    case 'activation-source-face-down': return stage === 'conditions';
    case 'set-turn-invalid':
    case 'future-set-turn': return stage === 'commit' && isField(link.source.location);
    case 'life-point-payment-invalid':
      return stage === 'cost' && rows.every(row => row.capability !== 'supported'
        || row.action.kind !== 'payLifePoints' || isUnconditional(row));
    case 'restriction-violated':
      if (stage === 'window') return true;
      // 先に盤面を変えず、発動元自身を必ず支払うコストに限る。
      return stage === 'cost' && entry?.capability === 'supported' && isUnconditional(entry)
        && !entry.choices.length && entry.action.kind === 'move' && entry.action.cause === 'cost'
        && entry.action.selector.relation === 'effectSource'
        && rows.slice(0, rows.indexOf(entry)).every(row => row.capability === 'supported'
          && row.action.kind === 'choose');
    default: return false;
  }
}

function judgeRefusal(issue: OperationFailure, stage: RefusalStage, link: ChainLink,
  unbound?: Diagnostic, rows: readonly EffectClause[] = [], trial?: ResponseTrialChoices):
  TrialFailure {
  const { diagnostic } = issue;
  const unknown = issue.status === '情報不足' || issue.status === '自動判定未対応';
  if (!unbound && !unknown && isDefiniteRefusal(diagnostic.code, stage, link, rows, trial)) {
    const isSourceIndependent = stage === 'timing' || stage === 'conditions'
      || (stage === 'window' && diagnostic.code !== 'restriction-violated')
      || diagnostic.code === 'life-point-payment-invalid';
    return { ok: false, kind: 'cannot', diagnostic, missingFacts: [], isSourceIndependent };
  }
  const missingFacts: Diagnostic[] = [];
  if (unbound) missingFacts.push(unbound);
  if (unknown) missingFacts.push({ ...diagnostic,
    clauseKey: diagnostic.clauseKey ?? (stage === 'cost' ? trial?.entry?.key : undefined) });
  const keys = new Set<string>();
  if (diagnostic.code === 'selector-fact-unknown') {
    const index = diagnostic.path[0] === 'clauses' && diagnostic.path[1];
    const row = typeof index === 'number' ? rows[index] : trial?.entry;
    if (row?.subjectChoice !== undefined) keys.add(row.subjectChoice);
  }
  if (!missingFacts.length) {
    for (const key of trial?.bindings ?? []) keys.add(key);
    if (!keys.size) keys.add(diagnostic.clauseKey ?? trial?.entry?.key
      ?? String(diagnostic.path.at(-1) ?? 'source'));
  }
  for (const key of keys) {
    missingFacts.push(failResponse('activation-cost-unverified', key).diagnostic);
  }
  return { ok: false, kind: 'undecidable', diagnostic: missingFacts[0], missingFacts };
}

function checkResponseTiming(state: GameState, link: ChainLink, definition: EffectDefinition,
  catalog: Catalog, rows: readonly EffectClause[]) {
  const responded = getRespondedLink(state, link);
  const context = createActivationTimingContext(state, catalog, link.actor, link.source,
    CURRENT_EVALUATOR_VERSION, link);
  const timing = checkActivationTiming(state, definition, responded, link.committedAt,
    matchActivationTiming(state, definition, context), CURRENT_EVALUATOR_VERSION, context);
  if (timing) return timing;
  const placement = checkFixedHandPlacement(rows, link, catalog)
    ?? checkTrapHandMethod(state, link, catalog, CURRENT_EVALUATOR_VERSION);
  if (placement) return placement;
  if (definition.domain !== 'spellTrap' || link.source.location.zone !== 'hand'
    || state.turnPlayer === link.actor) return;
  const card = catalog.cards.find(row => row.konamiId === definition.konamiId);
  if (!card?.isQuickPlaySpell) return;
  const fixed = rows.filter(row => isUnconditional(row)
    && row.choices.every(choice => choice.kind === 'option')
    && row.capability === 'supported' && row.action.kind === 'move'
    && row.action.selector.zones.length === 1 && row.action.selector.zones[0] === 'hand');
  if (isCardActivation({ ...definition, clauses: fixed })) {
    return checkHandActivationPermission(state, link, catalog);
  }
}

function checkFixedPayments(state: GameState, rows: readonly EffectClause[],
  link: ChainLink, catalog: Catalog) {
  const opponent = link.actor === 'self' ? 'opponent' : 'self';
  const payments = rows.flatMap(row => row.capability === 'supported'
    && row.action.kind === 'payLifePoints' && isUnconditional(row)
    ? [{ ...row.action, player: row.action.payer === 'other' ? opponent : link.actor }] : []);
  if (!payments.length) return;
  const result = applyOperations(state, payments, { nodeId: link.committedAt, catalog,
    evaluator: CURRENT_EVALUATOR_VERSION, phase: 'activation' });
  if (!result.ok) return result;
}

function* findResponse(state: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition, catalog: Catalog,
  unbound?: Diagnostic): Generator<ClauseOutcome[], TrialFailure> {
  const search: ResponseSearch = { remaining: RESPONSE_SEARCH_LIMIT, exhausted: false };
  const rows = definition.clauses.filter(entry => entry.phase === 'activation');
  const timing = checkResponseTiming(state, link, definition, catalog, rows);
  if (timing) return judgeRefusal(timing, 'timing', link, unbound);
  const responded = getActivationSource(state, getRespondedLink(state, link)) ?? null;
  const conditions = checkActivationConditions(state, catalog, definition, link.actor, link.source,
    responded);
  if (conditions.kind === 'disproved') {
    return judgeRefusal({ ok: false, diagnostic: conditions.finding, status: conditions.status },
      'conditions', link, unbound);
  }
  const contract = judgeActivationContract(state, definition, link, catalog,
    CURRENT_EVALUATOR_VERSION, undefined, undefined, search);
  const limit = () => judgeRefusal(failResponse('response-search-limit'), 'commit', link);
  if (search.exhausted) return limit();
  if (contract?.status === '条件を満たさない') {
    return judgeRefusal({ ok: false, diagnostic: contract.finding, status: contract.status },
      'conditions', link, unbound);
  }
  const missingTarget = findMissingRequiredTarget(state, rows, link, catalog);
  if (missingTarget) return judgeRefusal(missingTarget, 'conditions', link, unbound);
  const spent = checkSharedUsageLimit(state, link, definition, CURRENT_EVALUATOR_VERSION);
  if (spent) return judgeRefusal(spent, 'commit', link, unbound);
  const payment = checkFixedPayments(state, rows, link, catalog);
  if (payment) return judgeRefusal(payment, 'cost', link, unbound, rows.filter(isUnconditional));
  const unknown = yield* tryBindings();
  const failure = unknown
    ?? judgeRefusal(failResponse('activation-cost-unverified', 'option'), 'cost', link, unbound);
  if (failure.kind === 'undecidable' && conditions.kind === 'undecidable') {
    const { finding } = conditions;
    if (!failure.missingFacts.some(fact => fact.code === finding.code
      && fact.detail === finding.detail && fact.factKey === finding.factKey)) {
      failure.missingFacts.push(finding);
    }
    if (conditions.status === '情報不足' && failure.diagnostic.code === 'activation-cost-unverified') {
      failure.diagnostic = finding;
    }
  }
  return failure;
  function* tryBindings(): Generator<ClauseOutcome[], TrialFailure | undefined> {
    const hasCompleteOptionDomain = !unbound && definition.clauses.some(row => row.whenOption)
      && rows.some(row => row.choices.some(choice => choice.kind === 'option'))
      && rows.every(row => row.isMandatory && row.capability === 'supported'
        && (row.action.kind === 'choose' || row.action.kind === 'payLifePoints')
        && row.choices.every(choice => choice.kind === 'option'));
    let hasRefusedOption = false;
    let unknown: TrialFailure | undefined;
    for (const { trial, prepared } of prepareResponses(state, link, rows, catalog)) {
      if (!takeSearchStep(search)) return limit();
      const result = prepared.ok
        ? tryResponse(state, window, link, definition, catalog, prepared.clauses, search)
        : prepared;
      if (search.exhausted) return limit();
      if (result.ok) {
        yield result.clauses;
        continue;
      }
      const issue = judgeRefusal(result, prepared.ok ? 'commit' : 'cost', link, unbound,
        rows, trial);
      if (issue.kind === 'cannot') return issue;
      // この選択肢だけの不成立を記録し、ほかの選択肢の確定も最後まで試す。
      if (hasCompleteOptionDomain && result.status === '条件を満たさない'
        && ['activation-applicability-unmet', 'life-point-payment-invalid'].includes(
          result.diagnostic.code)) {
        hasRefusedOption = true;
        continue;
      }
      if (!unknown || issue.diagnostic.code === 'recorded-activation-unverified'
        || (unknown.diagnostic.code === 'activation-cost-unverified'
        && issue.diagnostic.code !== 'activation-cost-unverified')) unknown = issue;
    }
    if (unknown || !hasRefusedOption) return unknown;
    return { ok: false, kind: 'cannot', missingFacts: [],
      diagnostic: failResponse('response-options-refused').diagnostic };
  }
}

/** この盤面で成立する対象と支払いの組を順に返す。 */
export function* listLegalResponses(board: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition | undefined, catalog: Catalog):
  Generator<ClauseOutcome[], TrialFailure> {
  const { source, actor } = link;
  const issue = checkResponseWindow(board, window, actor, catalog, source, undefined, undefined,
    CURRENT_EVALUATOR_VERSION);
  if (issue?.diagnostic.code === 'unnamed-cards') return judgeRefusal(issue, 'source', link);
  const unbound = definition && findUnboundSource(board, link, definition, catalog);
  if (issue?.diagnostic.factKey === 'copyRestriction') {
    const combined = checkActivationCopyFacts(board, link, catalog);
    if (combined?.status === '条件を満たさない') {
      return judgeRefusal(combined, 'commit', link, unbound);
    }
  }
  if (issue) return judgeRefusal(issue, 'window', link, unbound);
  if (!board.cards.some(card => card.instanceId === source.instanceId
    && matchesLocation(card.location, source.location))) {
    const absent = failNode('source-mismatch', link.committedAt, ['source'], source.instanceId);
    return judgeRefusal(absent, 'source', link, unbound);
  }
  if (!definition) return judgeRefusal(failNode('definition-missing', link.committedAt,
    ['effect']), 'source', link);
  return yield* findResponse(board, window, link, definition, catalog, unbound);
}
