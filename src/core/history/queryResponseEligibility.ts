import type { Catalog, EffectClause, EffectDefinition, EffectReference }
  from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { OperationFailure } from '../operations/operationMessages';
import { getKnownCardName } from '../state/cardProperties';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { isCardActivation } from './activationConditions';
import { applyNode } from './applyNode';
import { getHypotheticalHandCard, introduceHandCard } from './applyPremises';
import type { ChainLink, ResponseWindow } from './chain';
import { checkResponseWindow } from './checkResponseWindow';
import { checkGrantSource, checkHandActivationPermission } from './checkSource';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome, type ExecutableNode } from './history';
import { failNode } from './historyMessages';
import { prepareResponses, failResponse, type ResponseTrialChoices } from './responseClauses';
import { responseMessages } from './responseMessages';
import { checkActivationTiming, getRespondedLink } from './responseBinding';
import { getExpectedUsageTransitions } from './usageRules';

function createQueryLink(state: GameState, source: LocatedCard, actor: Player,
  effect: EffectReference): ChainLink {
  let index = state.history?.length ?? 0;
  while (state.history?.some(step => step.nodeId === `node:query-${index}`
    || step.windowId === `window:query-${index}` || step.linkId === `link:query-${index}`
    || step.chainId === `chain:query-${index}`) || state.window?.id === `window:query-${index}`
    || state.chain?.links.some(entry => entry.link.id === `link:query-${index}`)) index++;
  return { id: `link:query-${index}`, committedAt: `node:query-${index}`, actor, source, effect,
    number: (state.chain?.links.length ?? 0) + 1,
    chainId: state.chain?.id ?? `chain:query-${index}` };
}

function findUnboundSource(state: GameState, link: ChainLink, definition: EffectDefinition,
  catalog: Catalog): Diagnostic | undefined {
  if (definition.domain === 'granted') {
    const possible = state.cards.some(card => {
      if (card.identity.kind === 'known' && card.identity.konamiId !== definition.konamiId) {
        return false;
      }
      const issue = checkGrantSource(state, { ...link, grantSource: card }, catalog, definition);
      return !issue || issue.status === '情報不足';
    });
    if (possible) return failNode('grant-source-missing', link.committedAt,
      ['lifecycle', 'link', 'grantSource'], link.source.instanceId).diagnostic;
    return;
  }
  if (definition.domain !== 'spellTrap' || link.source.location.zone !== 'hand'
    || state.turnPlayer === link.actor) return;
  const spell = catalog.cards.find(card => card.konamiId === definition.konamiId);
  if (!spell?.isQuickPlaySpell) return;
  for (const { identity, location, instanceId } of state.cards) {
    if (!isField(location) || location.face !== 'up' || location.controller !== link.actor
      || identity.kind !== 'known') continue;
    const card = catalog.cards.find(row => row.konamiId === identity.konamiId);
    if (!card) continue;
    for (const effect of [...card.effects, ...(card.previousEffects ?? [])]) {
      if (!effect.permitsQuickPlayFromHand) continue;
      const source = { instanceId, occurrenceId: location.occurrenceId };
      const pinned = { ...link, handActivationPermission: { source, effect } };
      const failure = checkHandActivationPermission(state, pinned, catalog);
      if (failure?.status === '情報不足') return failure.diagnostic;
      if (!failure) return {
        code: 'hand-permission-unverified', reason: responseMessages['hand-permission-unverified'],
        nodeId: link.committedAt, path: ['lifecycle', 'link', 'handActivationPermission'],
        detail: instanceId };
    }
  }
}

function tryResponse(state: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition, catalog: Catalog, clauses: ClauseOutcome[]) {
  const id = link.committedAt;
  const opens = { kind: 'link', id: `window:${id.slice('node:'.length)}`,
    chainId: link.chainId, linkId: link.id } as const;
  const lifecycle = { kind: 'activate', opens, respondsTo: window, link } as const;
  const actor = link.actor;
  const node: ExecutableNode = { id, parentId: state.history?.at(-1)?.nodeId ?? null,
    actor, lifecycle, phase: state.phase, memo: [], processing: { mode: 'automatic' }, clauses,
    premises: [], versions: { evaluator: CURRENT_EVALUATOR_VERSION, rules: '1',
      definitions: [link.effect] }, usageTransitions: [] };
  const transitions = definition.usage.map(policy => getExpectedUsageTransitions(state, node,
    definition, policy, true, link.source, link));
  if (transitions.some(result => !result)) return failResponse('activation-cost-unverified');
  node.usageTransitions = transitions.flatMap(row => row ?? []);
  const result = applyNode(state, node, catalog);
  if (!result.ok) return result;
  if (result.judgment?.status === '合法') return { ok: true, clauses } as const;
  if (!result.judgment) return failResponse('activation-cost-unverified');
  return { ok: false, status: result.judgment.status,
    diagnostic: result.judgment.finding } as const;
}

type RefusalStage = 'window' | 'timing' | 'source' | 'cost' | 'commit';
type TrialFailure = { ok: false; kind: 'cannot' | 'undecidable'; diagnostic: Diagnostic;
  missingFacts: Diagnostic[] };
type TrialResult = TrialFailure | { ok: true; clauses: ClauseOutcome[] };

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
    case 'response-source-invalid': return stage === 'timing';
    case 'usage-limit-reached':
    case 'activation-condition-unmet': return stage === 'commit';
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
    return { ok: false, kind: 'cannot', diagnostic, missingFacts: [] };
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

function findResponse(state: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition, catalog: Catalog, unbound?: Diagnostic): TrialResult {
  const rows = definition.clauses.filter(entry => entry.phase === 'activation');
  const timing = checkResponseTiming(state, link, definition, catalog, rows);
  if (timing) return judgeRefusal(timing, 'timing', link, unbound);
  let refusal: TrialFailure | undefined, unknown: TrialFailure | undefined;
  for (const { trial, prepared } of prepareResponses(state, link, rows, catalog)) {
    const result = prepared.ok
      ? tryResponse(state, window, link, definition, catalog, prepared.clauses) : prepared;
    if (result.ok) return result;
    const issue = judgeRefusal(result, prepared.ok ? 'commit' : 'cost', link, unbound, rows, trial);
    if (issue.kind === 'undecidable') unknown ??= issue;
    else refusal ??= issue;
  }
  return unknown ?? refusal ?? judgeRefusal(failResponse('activation-cost-unverified', 'option'),
    'cost', link, unbound);
}

/** 仮定した手札（または指定した手札・セット済みの個体）で、元の窓に応答できるか調べる。 */
export function queryResponseEligibility(state: GameState, window: ResponseWindow,
  effect: EffectReference, catalog: Catalog, premise: { player: Player; source?: LocatedCard }) {
  const actor = premise.player;
  const board = { ...state };
  const handCard = getHypotheticalHandCard(board, actor,
    { kind: 'known', konamiId: effect.konamiId });
  const source = premise.source ?? handCard;
  if (!premise.source) introduceHandCard(board, handCard);
  const { konamiId, effectKey, revision, domain, printedLabel } = effect;
  const link = createQueryLink(board, source, actor, { konamiId, effectKey, revision, domain,
    printedLabel });
  const definition = findEffectDefinition(catalog, effect);
  const facts = { player: actor, window, phase: state.phase, effect: link.effect,
    source: source.location, assumedInHand: !premise.source, conditions: definition?.conditions,
    usage: definition?.usage, uses: state.usages.filter(row => row.subject.player === actor),
    respondedLink: window.kind === 'link' ? state.chain?.links.at(-1)?.link : undefined };
  const name = getKnownCardName(catalog, konamiId);
  const card = name ? `「${name}」` : 'このカード';
  const issue = checkResponseWindow(board, window, actor, catalog, source);
  const unbound = definition && findUnboundSource(board, link, definition, catalog);
  let result: TrialResult;
  if (issue) result = judgeRefusal(issue, 'window', link, unbound);
  else if (!board.cards.some(card => card.instanceId === source.instanceId)) {
    const absent = failNode('source-mismatch', link.committedAt, ['source'], source.instanceId);
    result = judgeRefusal(absent, 'source', link, unbound);
  } else if (!definition) {
    result = judgeRefusal(failNode('definition-missing', link.committedAt, ['effect']),
      'source', link);
  } else result = findResponse(board, window, link, definition, catalog, unbound);
  if (result.ok) {
    return { kind: 'can', code: 'response-available',
      reason: responseMessages['response-available'](card),
      facts: { ...facts, clauses: result.clauses.filter(clause => clause.status === 'applied') },
      missingFacts: [] } as const;
  }
  const diagnostic = nameDiagnosticCard(result.diagnostic, board, catalog);
  const missingFacts = result.missingFacts.map(fact => nameDiagnosticCard(fact, board, catalog));
  const reason = diagnostic.reason.includes(card) ? diagnostic.reason
    : responseMessages['response-detail'](card, diagnostic.reason);
  return { kind: result.kind, code: diagnostic.code, reason, facts, missingFacts } as const;
}
