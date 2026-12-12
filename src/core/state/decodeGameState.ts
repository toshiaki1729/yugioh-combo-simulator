import type { GameState, IdentityLayout, PlayerState } from './gameState';
import { decodeRulesContext } from '../catalog/decodeEvidence';
import { fail } from '../decoding/messages';
import { getCandidates, pruneCandidates } from './instanceAssignments';
import { collectLayouts, MAX_IDENTITY_LAYOUTS, projectCandidates } from './layoutBounds';
import { projectOrders, type View } from './identityLayouts';
import { getCertainResultOwners, retainResultOwners } from './resultOwners';
import type { Decoder, RecordPath } from '../decoding/decoder';
import { decodeDeckRegistration } from '../deck/decodeDeck';
import {
  array, byPresence, literals, nullable, object, optional, readBoolean, readCount, readPositive,
  readString, uniqueArray, variants,
} from '../decoding/decoder';
import {
  chainId, instanceId, linkId, negationPeriod, nodeId, occurrenceId, phase, player, strings,
  moveReason, summonMethod, treatedAsSummon, windowId,
} from '../decoding/vocabulary';
import { decodeChainState, decodeResponseWindow, decodeTriggerOrder } from '../history/decodeChain';
import { hasValidLinkWindow } from '../history/checkLinkWindow';
import {
  decodeActiveRestriction, decodeDeckKnowledge, decodeUsageCommitment, decodeUsageSubject,
  decodeUsageTransition,
} from '../operations/decodeOperations';
import {
  cardFields, decodeCardInstance, decodeFieldOccurrence, decodeLocatedCard, decodeLocation,
} from './decodeCards';

/** プレイヤーの残り回数と、各プレイヤーが知るデッキの順序を読む。 */
const decodePlayerState: Decoder<PlayerState> = object({
  registeredDeck: nullable(decodeDeckRegistration), lifePoints: readCount,
  extraDeckOriginals: optional(uniqueArray(instanceId, id => id)),
  normalSummonsRemaining: readCount, remainingDeckCount: nullable(readCount),
  deckKnowledgeByViewer: object({ self: decodeDeckKnowledge, opponent: decodeDeckKnowledge }),
  recordedDeckOrder: optional(decodeDeckKnowledge),
});

const histories = {
  usages: array(object({ subject: decodeUsageSubject, turn: readPositive,
    reservations: array(decodeUsageCommitment), consumed: readCount })),
  declarations: array(object({ player, historyKey: readString, turn: readPositive,
    konamiId: readPositive })),
  restrictions: uniqueArray(decodeActiveRestriction, entry => entry.id, ['id']),
};
const candidates = uniqueArray(instanceId, id => id);
const decodeNegatedEffects = array(object({ occurrence: decodeFieldOccurrence, ...negationPeriod,
  turn: optional(readPositive), source: optional(decodeLocatedCard), startsAt: optional(nodeId) }));
const order = object({ knownTop: array(readCount), unordered: array(readCount),
  knownBottom: array(readCount) });
const layouts = array(object({ domains: array(candidates), bindings: array(candidates),
  orders: object({ self: order, opponent: order }) }));
const stateCard = object({ ...cardFields, owner: nullable(player), location: decodeLocation,
  knownTo: array(player), setTurn: optional(readPositive),
  canActivateOnSetTurn: optional(readBoolean),
  recordedAliases: optional(candidates),
  recordedSlotOrigin: optional(object({ resultId: instanceId, candidates,
    returned: optional(readBoolean) })),
  countsOnly: optional(readBoolean),
  possibleInstances: optional(object({ actual: candidates, self: candidates,
    opponent: candidates })),
});
/** 再生を行わず盤面の各記録を読む。 */
const resultOrigins = uniqueArray(object({ resultId: instanceId, originals: candidates }),
  entry => entry.resultId, ['resultId']);

const events = optional(array(variants('kind', {
  nodeId, actor: player, instanceId, from: decodeLocation, to: decodeLocation, group: readString,
  chainId: optional(chainId), windowId: optional(windowId),
}, {
  summon: { method: summonMethod, treatedAs: optional(treatedAsSummon) },
  move: { method: (input, path) => input === 'draw' || input === 'banishTop'
    ? { ok: true, value: input } as const : moveReason(input, path) },
})));

const readState: Decoder<GameState> = object({
  turn: readPositive, turnPlayer: player, phase,
  rulesContext: optional(decodeRulesContext),
  recordedState: optional(readBoolean),
  recordedDeckActions: optional(array(object({
    kind: literals('draw', 'banishTop'), player, nodeId: optional(nodeId),
    results: array(nullable(instanceId)),
  }))),
  retiredDeckResults: optional(candidates),
  retiredResultOrigins: optional(resultOrigins),
  players: object({ self: decodePlayerState, opponent: decodePlayerState }),
  cards: uniqueArray(stateCard, card => card.instanceId, ['instanceId']),
  layouts: optional(object({ actual: layouts, self: layouts, opponent: layouts })),
  limitedViews: optional(uniqueArray(literals('actual', 'self', 'opponent'), view => view)),
  ruleLayouts: optional(object({ self: optional(layouts), opponent: optional(layouts) })),
  resultOwners: optional(uniqueArray(object({ resultId: instanceId, owner: player }),
    entry => entry.resultId, ['resultId'])),
  identitySources: optional(uniqueArray(decodeCardInstance,
    card => card.instanceId, ['instanceId'])),
  retiredOccurrences: optional(uniqueArray(occurrenceId, id => id)),
  reserved: array(instanceId), chain: nullable(decodeChainState),
  window: nullable(decodeResponseWindow),
  windowEvents: events, chainEvents: events,
  pendingTriggers: decodeTriggerOrder,
  history: optional(uniqueArray(object({ nodeId, windowId: optional(windowId),
    chainId: optional(chainId), linkId: optional(linkId),
    recordsDeckActions: optional(readBoolean),
    usageTransitions: array(decodeUsageTransition) }), entry => entry.nodeId)),
  departedNegatedOccurrences: optional(uniqueArray(
    byPresence('startsAt', object({ occurrenceId, startsAt: nodeId }), occurrenceId),
    entry => typeof entry === 'string' ? entry : entry.occurrenceId)),
  banishOnDeparture: optional(array(decodeFieldOccurrence)),
  ...histories, negatedEffects: decodeNegatedEffects,
  assumptions: strings, manualNodeIds: array(nodeId), unverifiedResolution: optional(nodeId),
});

function checkDomains(rows: IdentityLayout['domains'], originals: ReadonlySet<string>,
  at: RecordPath) {
  if (rows.length !== originals.size || rows.some(row => row.some(id => !originals.has(id)))) {
    return fail('invalid-identity-layout', at);
  }
  const feasible = pruneCandidates(rows);
  if (!feasible) return fail('invalid-identity-layout', at);
  const slot = rows.findIndex((row, i) => row.length !== feasible[i].length);
  if (slot >= 0) return fail('invalid-identity-layout', [...at, slot]);
}

function checkLayout(state: GameState, layout: IdentityLayout, originals: ReadonlySet<string>,
  issued: ReadonlySet<string>, here: RecordPath) {
  const domains = checkDomains(layout.domains, originals, [...here, 'domains']);
  if (domains) return domains;
  const bindings = layout.bindings.flat();
  if (layout.bindings.length !== state.cards.length || bindings.length !== issued.size
    || new Set(bindings).size !== bindings.length
    || bindings.some(id => !issued.has(id) || originals.has(id))) {
    return fail('invalid-identity-layout', [...here, 'bindings']);
  }
  for (const owner of ['self', 'opponent'] as const) {
    const order = layout.orders[owner];
    const slots = [...order.knownTop, ...order.unordered, ...order.knownBottom];
    const deck = state.cards.flatMap((card, i) => card.location.zone === 'deck'
      && card.location.player === owner ? [i] : []);
    if (deck.length !== slots.length || deck.some(i => !slots.includes(i))) {
      return fail('invalid-identity-layout', [...here, 'orders', owner]);
    }
  }
}

function checkProjection(state: GameState, view: View, originals: ReadonlySet<string>,
  path: RecordPath) {
  const limited = state.limitedViews?.includes(view);
  const entries = state.layouts?.[view];
  if (!entries?.length && !limited && state.layouts) {
    return fail('invalid-identity-layout', [...path, 'layouts', view]);
  }
  const rows = state.cards.map(card => getCandidates(card, view));
  const invalid = checkDomains(rows, originals, [...path, 'cards']);
  if (invalid) return invalid;
  if (!entries?.length) return;
  const exact = projectCandidates(entries);
  const slot = rows.findIndex((row, i) => exact[i].some(id => !row.includes(id))
    || (!limited && row.length !== exact[i].length));
  if (slot >= 0) {
    return fail('invalid-identity-layout', [...path, 'cards', slot, 'possibleInstances', view]);
  }
}

function checkRuleLayouts(state: GameState, originals: ReadonlySet<string>,
  issued: ReadonlySet<string>, path: RecordPath) {
  for (const player of ['self', 'opponent'] as const) {
    const layouts = state.ruleLayouts?.[player];
    if (!layouts) continue;
    const at = [...path, 'ruleLayouts', player];
    if (!state.limitedViews?.includes(player) || !layouts.length) {
      return fail('invalid-identity-layout', at);
    }
    for (const [index, layout] of layouts.entries()) {
      const invalid = checkLayout(state, layout, originals, issued, [...at, index]);
      if (invalid) return invalid;
      if (layout.domains.some((domain, slot) =>
        domain.some(id => !getCandidates(state.cards[slot], player).includes(id)))) {
        return fail('invalid-identity-layout', [...at, index, 'domains']);
      }
    }
  }
}

/** 割り当てを読み戻す時点で、各候補が少なくとも一つの完全な割り当てに含まれるか確かめる。 */
const decodeGameState: Decoder<GameState> = (input, path = []) => {
  const result = readState(input, path);
  if (!result.ok) return result;
  const state = result.value;
  const future = state.cards.findIndex(card =>
    card.setTurn !== undefined && card.setTurn > state.turn);
  if (future >= 0) return fail('future-set-turn', [...path, 'cards', future, 'setTurn']);
  if (!hasValidLinkWindow(state)) return fail('invalid-link-window', [...path, 'window']);
  const { layouts, cards, identitySources } = state;
  if (!layouts && (state.limitedViews?.length || state.resultOwners?.length || state.ruleLayouts)) {
    return fail('invalid-identity-layout', [...path, 'layouts']);
  }
  if (!layouts && !cards.some(card => card.possibleInstances)) return result;
  const originals = new Set((identitySources ?? cards).map(card => card.instanceId));
  if (originals.size !== cards.length) {
    return fail('invalid-identity-layout', [...path, 'identitySources']);
  }
  if (state.recordedState && !layouts) {
    const slot = cards.findIndex(card => {
      const candidates = getCandidates(card, 'actual');
      return !candidates.length || candidates.some(id => !originals.has(id));
    });
    return slot === -1 ? result : fail('invalid-identity-layout', [...path, 'cards', slot]);
  }
  const issued = new Set(layouts?.actual[0]?.bindings.flat());
  const invalidRules = checkRuleLayouts(state, originals, issued, path);
  if (invalidRules) return invalidRules;
  for (const view of ['actual', 'self', 'opponent'] as const) {
    const entries = layouts?.[view] ?? [];
    const limited = state.limitedViews?.includes(view);
    const expected = view === 'actual' ? 1 : 0;
    if (limited && (entries.length !== expected
      || cards.some(card => !card.possibleInstances))) {
      return fail('invalid-identity-layout', [...path, 'layouts', view]);
    }
    for (const [index, layout] of entries.entries()) {
      const at = [...path, 'layouts', view, index];
      const invalid = checkLayout(state, layout, originals, issued, at);
      if (invalid) return invalid;
    }
    const invalid = checkProjection(state, view, originals, path);
    if (invalid) return invalid;
    if (view === 'actual' && state.resultOwners?.length) {
      const known = getCertainResultOwners(state, entries);
      const index = state.resultOwners.findIndex(({ resultId, owner }) =>
        known.get(resultId) !== owner);
      if (index >= 0) return fail('invalid-identity-layout', [...path, 'resultOwners', index]);
    }
    // 旧形式で上限を超えていた場合も、その時点の全候補を確認してから縮約する。
    if (layouts && entries.length > MAX_IDENTITY_LAYOUTS) {
      const compact = collectLayouts(state, view, entries, false, layout => [layout]);
      if (compact.limited && view === 'actual') retainResultOwners(state, entries);
      if (compact.limited) state.limitedViews = [...state.limitedViews ?? [], view];
      layouts[view] = compact.limited && view !== 'actual' ? [] : compact.layouts;
    }
  }
  if (state.limitedViews?.length) {
    for (const owner of ['self', 'opponent'] as const) projectOrders(state, owner);
  }
  return result;
};

export { decodeGameState, decodeNegatedEffects, decodePlayerState, histories };
