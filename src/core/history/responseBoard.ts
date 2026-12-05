import type { Catalog, EffectClause, EffectDefinition }
  from '../catalog/definitions';
import type { Diagnostic } from '../judgment/judgment';
import type { OperationFailure } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import { isField, matchesLocation } from '../state/locations';
import { checkActivationConditions, isCardActivation } from './activationConditions';
import type { ChainLink, ResponseWindow } from './chain';
import { checkResponseWindow } from './checkResponseWindow';
import { checkHandActivationPermission, findUnboundSource } from './checkSource';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome } from './history';
import { failNode } from './historyMessages';
import type { ResponseTrialChoices } from './responseClauses';
import { preparePaymentTrials, prepareResponses, tryResponse } from './responseTrials';
import { failResponse } from './responseMessages';
import { checkActivationTiming, getActivationSource, getRespondedLink } from './responseBinding';
import { checkFixedHandPlacement } from './handActivationPlacement';
import { checkTrapHandMethod } from './trapHandMethod';
import { findMissingRequiredTarget } from './responseTargets';

type RefusalStage = 'window' | 'timing' | 'source' | 'conditions' | 'cost' | 'commit';
type TrialFailure = { ok: false; kind: 'cannot' | 'undecidable'; diagnostic: Diagnostic;
  missingFacts: Diagnostic[]; isSourceIndependent?: boolean };
/** 成立した発動記録、または不成立の診断と不足した情報。 */
export type TrialResult = TrialFailure | { ok: true; clauses: ClauseOutcome[] };

/** 使用回数の不成立が、元の個体を替えても同じ制限によるものかを調べる。 */
export function hasSharedUsageRefusal(definition: EffectDefinition, issue: TrialFailure) {
  if (issue.kind !== 'cannot' || issue.diagnostic.code !== 'usage-limit-reached') return false;
  const policy = definition.usage.find(row => row.key === issue.diagnostic.detail);
  return policy?.scope === 'player' || policy?.scope === 'group'
    || (policy?.scope === 'cardName' && definition.domain !== 'granted');
}

function isUnconditional(entry: EffectClause) {
  return entry.isMandatory && !entry.whenOption && entry.requiresApplied === undefined
    && entry.subjectChoice === undefined;
}

// 許可した診断と検査箇所の組だけを確定した不成立とする。
function isDefiniteRefusal(code: string, stage: RefusalStage, link: ChainLink,
  rows: readonly EffectClause[], entry?: EffectClause) {
  switch (code) {
    case 'window-mismatch':
    case 'trigger-order-invalid':
    case 'invalid-link-window':
    case 'duel-ended': return stage === 'window';
    case 'effect-timing-invalid':
    case 'trap-hand-method-excluded':
    case 'hand-activation-placement':
    case 'response-source-invalid': return stage === 'timing';
    case 'usage-limit-reached': return stage === 'commit';
    case 'activation-condition-unmet': return stage === 'conditions' || stage === 'commit';
    case 'activation-target-missing': return stage === 'conditions';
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
  if (!unbound && !unknown && isDefiniteRefusal(diagnostic.code, stage, link, rows, trial?.entry)) {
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
  const timing = checkActivationTiming(state, definition, getRespondedLink(state, link),
    link.committedAt);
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

function* findResponse(state: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition, catalog: Catalog, commitState: GameState,
  unbound?: Diagnostic, knowledge?: GameState): Generator<ClauseOutcome[], TrialFailure> {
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
  const missingTarget = findMissingRequiredTarget(state, rows, link, catalog);
  if (missingTarget) return judgeRefusal(missingTarget, 'conditions', link, unbound);
  let unknown: TrialFailure | undefined;
  for (const { trial, prepared } of prepareResponses(state, link, rows, catalog)) {
    const result = prepared.ok
      ? tryResponse(commitState, window, link, definition, catalog, prepared.clauses,
        knowledge && knowledge !== commitState ? [knowledge] : [])
      : prepared;
    if (result.ok) {
      yield result.clauses;
      continue;
    }
    const issue = judgeRefusal(result, prepared.ok ? 'commit' : 'cost', link, unbound, rows, trial);
    if (issue.kind === 'cannot') return issue;
    if (!unknown || issue.diagnostic.code === 'recorded-activation-unverified'
      || (unknown.diagnostic.code === 'activation-cost-unverified'
      && issue.diagnostic.code !== 'activation-cost-unverified')) unknown = issue;
  }
  if (knowledge && !unbound) {
    for (const { clauses, boards } of preparePaymentTrials(knowledge, link, rows, catalog)) {
      const result = tryResponse(commitState, window, link, definition, catalog, clauses, boards);
      if (result.ok) yield result.clauses;
      else if (result.diagnostic.code === 'recorded-activation-unverified') {
        unknown = judgeRefusal(result, 'commit', link);
      }
    }
  }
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
}

/** この盤面で成立する対象と支払いの組を順に返す。 */
export function* listLegalResponses(board: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition | undefined, catalog: Catalog, recorded: GameState,
  knowledge?: GameState): Generator<ClauseOutcome[], TrialFailure> {
  const { source, actor } = link;
  const issue = checkResponseWindow(board, window, actor, catalog, source, undefined, undefined,
    CURRENT_EVALUATOR_VERSION);
  const unbound = definition && findUnboundSource(board, link, definition, catalog);
  if (issue) return judgeRefusal(issue, 'window', link, unbound);
  if (!board.cards.some(card => card.instanceId === source.instanceId
    && matchesLocation(card.location, source.location))) {
    const absent = failNode('source-mismatch', link.committedAt, ['source'], source.instanceId);
    return judgeRefusal(absent, 'source', link, unbound);
  }
  if (!definition) return judgeRefusal(failNode('definition-missing', link.committedAt,
    ['effect']), 'source', link);
  return yield* findResponse(board, window, link, definition, catalog, recorded,
    unbound, knowledge);
}
