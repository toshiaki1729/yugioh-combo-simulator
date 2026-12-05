import type { Catalog, EffectDefinition, EffectReference } from '../catalog/definitions';
import type { Player } from '../identifiers';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import { findEffectDefinition } from '../operations/effectPlacement';
import { projectHandSource } from '../state/hiddenSelectionCandidates';
import { getKnownCardName } from '../state/cardProperties';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { getHypotheticalHandCard, introduceHandCard } from './applyPremises';
import type { ChainLink, ResponseWindow } from './chain';
import type { ClauseOutcome } from './history';
import { hasSharedUsageRefusal, listLegalResponses, type TrialResult } from './responseBoard';
import { checkResponseSourceReservation, couldBeReservedHandCard } from './responseSelection';
import { hasKnownCompactedBindings, listResponseSourceBoards, projectResponseKnowledge }
  from './responseKnowledge';
import { tryResponse } from './responseTrials';
import { failResponse, responseMessages } from './responseMessages';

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

function checkHandSourceOriginals(boards: GameState[], recorded: GameState, window: ResponseWindow,
  link: ChainLink, definition: EffectDefinition, catalog: Catalog, aggregate: TrialResult,
  reservation: ReturnType<typeof checkResponseSourceReservation>): TrialResult {
  let shared: ClauseOutcome[][] | undefined;
  const refusals: Extract<TrialResult, { ok: false }>[] = [];
  let isBlockedForEveryOriginal = boards.length > 0;
  for (const board of boards) {
    const trials = listLegalResponses(board, window, link, definition, catalog, board, board);
    const step = trials.next();
    const hasActivation = !step.done;
    if (!shared) {
      shared = [];
      for (let candidate = step; !candidate.done; candidate = trials.next()) {
        shared.push(candidate.value);
      }
    } else {
      shared = shared.filter(clauses => tryResponse(board, window, link, definition, catalog,
        clauses, []).ok);
    }
    if (!hasActivation && step.value.kind === 'cannot') refusals.push(step.value);
    else if (!couldBeReservedHandCard(board, link.source, link.actor)) {
      isBlockedForEveryOriginal = false;
    }
  }
  if (refusals.length && refusals.length === boards.length) {
    const [first] = refusals;
    if (refusals.every(issue => issue.diagnostic.code === first.diagnostic.code
      && issue.diagnostic.detail === first.diagnostic.detail)) return first;
    const code = 'response-originals-refused';
    return { ok: false, kind: 'cannot', missingFacts: [], diagnostic: {
      code, path: ['source'], detail: link.source.instanceId, reason: responseMessages[code] } };
  }
  if (isBlockedForEveryOriginal && !aggregate.ok && aggregate.kind === 'cannot') return aggregate;
  if (isBlockedForEveryOriginal) {
    const sharedLimit = refusals.find(issue => hasSharedUsageRefusal(definition, issue));
    if (sharedLimit) return sharedLimit;
  }
  if (!reservation) {
    for (const clauses of shared ?? []) {
      if (tryResponse(recorded, window, link, definition, catalog, clauses, []).ok) {
        return { ok: true, clauses };
      }
    }
    if (!aggregate.ok && aggregate.kind === 'undecidable') return aggregate;
  }
  const check = failResponse('recorded-activation-unverified', link.source.instanceId).diagnostic;
  const missingFacts = reservation ? [reservation.diagnostic, check] : [check];
  return { ok: false, kind: 'undecidable', diagnostic: missingFacts[0], missingFacts };
}

function decideResponse(board: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition | undefined, catalog: Catalog, recorded: GameState,
  knowledge: GameState | undefined, originals: GameState[] | undefined,
  source: LocatedCard | undefined, card: string): TrialResult {
  const trials = listLegalResponses(board, window, link, definition, catalog, recorded, knowledge);
  const first = trials.next();
  const result: TrialResult = first.done ? first.value : { ok: true, clauses: first.value };
  const reservation = checkResponseSourceReservation(board, link.actor, source, card);
  if (originals?.length === 0 && definition && !reservation) {
    for (let step = first; !step.done; step = trials.next()) {
      if (hasKnownCompactedBindings(board, link.actor, link.source, definition, step.value)) {
        return { ok: true, clauses: step.value };
      }
    }
  }
  if (originals && definition) {
    if (!originals.length && !result.ok && (result.isSourceIndependent
      || hasSharedUsageRefusal(definition, result))) return result;
    return checkHandSourceOriginals(originals, recorded, window, link, definition, catalog,
      result, reservation);
  }
  if (reservation && (result.ok || result.kind === 'undecidable')) {
    const missingFacts = result.ok ? [] : result.missingFacts.filter(
      fact => fact.code === 'recorded-activation-unverified');
    const diagnostic = reservation.diagnostic;
    return { ok: false, kind: 'undecidable', diagnostic,
      missingFacts: [diagnostic, ...missingFacts] };
  }
  return result;
}

/** 仮定した手札（または指定した手札・セット済みの個体）で、元の窓に応答できるか調べる。 */
export function queryResponseEligibility(state: GameState, window: ResponseWindow,
  effect: EffectReference, catalog: Catalog, premise: { player: Player; source?: LocatedCard }) {
  const actor = premise.player;
  const recorded = { ...(premise.source ? projectHandSource(state, premise.source, catalog, actor)
    : state) };
  const handCard = getHypotheticalHandCard(recorded, actor,
    { kind: 'known', konamiId: effect.konamiId });
  const source = premise.source ?? handCard;
  if (!premise.source) introduceHandCard(recorded, handCard);
  const definition = findEffectDefinition(catalog, effect);
  const originals = premise.source && listResponseSourceBoards(recorded, actor, premise.source);
  const board = projectResponseKnowledge(recorded, actor, definition, !!originals);
  const { konamiId, effectKey, revision, domain, printedLabel } = effect;
  const link = createQueryLink(board, source, actor, { konamiId, effectKey, revision, domain,
    printedLabel });
  const responded = window.kind === 'link' ? state.chain?.links.at(-1) : undefined;
  const facts = { player: actor, window, phase: state.phase, effect: link.effect,
    source: source.location, assumedInHand: !premise.source, conditions: definition?.conditions,
    usage: definition?.usage, uses: state.usages.filter(row => row.subject.player === actor),
    respondedLink: responded?.link, respondedActivationChoices: responded?.activationChoices };
  const name = getKnownCardName(catalog, konamiId);
  const card = name ? `「${name}」` : 'このカード';
  const knowledge = board === recorded ? undefined : board;
  const result = decideResponse(board, window, link, definition, catalog,
    premise.source ? state : recorded, knowledge, originals, premise.source, card);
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
