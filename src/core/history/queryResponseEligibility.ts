import type { Catalog, EffectReference } from '../catalog/definitions';
import type { Player } from '../identifiers';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import { findEffectDefinition } from '../operations/effectPlacement';
import { projectHandSource } from '../state/hiddenSelectionCandidates';
import { getKnownCardName } from '../state/cardProperties';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { getHypotheticalHandCard, introduceHandCard } from './applyPremises';
import type { ChainLink, ResponseWindow } from './chain';
import { listLegalResponses } from './responseBoard';
import { responseMessages } from './responseMessages';
import { checkMainDeckLocation } from '../operations/checkMainDeckLocation';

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

/** 仮定した手札（または指定した手札・セット済みの個体）で、元の窓に応答できるか調べる。 */
export function queryResponseEligibility(state: GameState, window: ResponseWindow,
  effect: EffectReference, catalog: Catalog, premise: { player: Player; source?: LocatedCard }) {
  const actor = premise.player;
  const recorded = { ...(premise.source ? projectHandSource(state, premise.source, catalog, actor)
    : state) };
  const handCard = getHypotheticalHandCard(recorded, actor,
    { kind: 'known', konamiId: effect.konamiId });
  const source = premise.source ?? handCard;
  const definition = findEffectDefinition(catalog, effect);
  const board = recorded;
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
  const candidate = premise.source && board.cards.find(row => row.instanceId === source.instanceId);
  const invalid = premise.source
    ? candidate && checkMainDeckLocation(board, candidate, catalog, card)
    : introduceHandCard(board, handCard, catalog, undefined, card);
  if (invalid) {
    const { code, reason } = invalid.diagnostic;
    return { kind: 'cannot', code, reason, facts, missingFacts: [],
      diagnostic: { ...invalid.diagnostic, status: invalid.status } } as const;
  }
  const trials = listLegalResponses(board, window, link, definition, catalog);
  const first = trials.next();
  const result = first.done ? first.value : { ok: true as const, clauses: first.value };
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
  return { kind: result.kind, code: diagnostic.code, reason, facts, missingFacts,
    diagnostic: { ...diagnostic, reason } } as const;
}
