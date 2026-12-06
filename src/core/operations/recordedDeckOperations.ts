import type { InstanceId, Player } from '../identifiers';
import type { GameState } from '../state/gameState';
import { getRecordedOriginals, refreshRecordedOrder, resolveRecordedReference, updateRecordedCards }
  from '../state/recordedCards';
import { checkRecordedReferences } from '../state/recordedSelection';
import { hasRecordedInstance } from '../state/introduceCard';
import { getTopCandidates, readKnownOrder } from '../state/retainDeckOrder';
import type { CardOutcome, RecordedOperation } from './operations';
import { failDeckOperation, failOperation } from './operationMessages';

/** 順序と記録した候補から、デッキの先頭として選べる枠を返す。 */
export function getRecordedDeckTop(state: GameState, player: Player) {
  const top = new Set(getTopCandidates(readKnownOrder(state, player, 'actual')));
  return state.cards.flatMap((card, index) => card.location.zone === 'deck'
    && card.location.player === player && top.has(card.instanceId) ? [index] : []);
}

/** 名前を指定しない結果は、移動し得た枠に候補を残したまま 1 枚を取り出す。 */
export function takeRecordedTop(state: GameState, player: Player, outcome: CardOutcome) {
  const isUnknown = outcome.kind === 'unknown';
  const id = isUnknown ? outcome.resultId : outcome.instanceId;
  const choices = isUnknown ? outcome.candidates : [id];
  const previous = state.cards;
  const originals = new Map((state.identitySources ?? previous).map(row => [row.instanceId, row]));
  if (isUnknown && hasRecordedInstance(state, id)) return failOperation('result-id-used', id);
  const unresolved = checkRecordedReferences(state, choices);
  if (unresolved) return unresolved;
  const available = getRecordedDeckTop(state, player);
  const deck = state.cards.flatMap((card, index) =>
    card.location.zone === 'deck' && card.location.player === player ? [index] : []);
  const domains = previous.map(getRecordedOriginals);
  const selected = matchTopCandidates(state, choices, available, domains,
    isUnknown ? outcome.owner : undefined, originals);
  const found = new Set<InstanceId>(deck.flatMap(index =>
    [previous[index].instanceId, ...domains[index]]));
  const slots = [...selected.keys()];
  if (!slots.length || new Set(choices).size !== choices.length
    || choices.some(choice => !found.has(choice))) return failOperation('deck-outcome-invalid', id);
  const position = slots.find(index => previous[index].instanceId === id) ?? slots[0];
  const pool = [...new Set([...selected.values()].flat())];
  const aliases = isUnknown ? new Map([[position, [id]]]) : undefined;
  const old = domains[position];
  for (const slot of slots) {
    if (slot !== position) domains[slot] = [...new Set([...domains[slot], ...old])];
  }
  domains[position] = pool;
  const origin = isUnknown ? { resultId: id, candidates: [...pool].sort() } : undefined;
  updateRecordedCards(state, domains, new Map([[position, id]]), aliases, origin);
  refreshRecordedOrder(state, player, previous);
  return { card: state.cards[position] };
}

function matchTopCandidates(state: GameState, choices: readonly InstanceId[],
  available: readonly number[], domains: readonly (readonly InstanceId[])[],
  owner: Player | undefined, originals: ReadonlyMap<InstanceId, { owner: Player | null }>) {
  const selected = new Map<number, readonly InstanceId[]>();
  const requested = new Set(choices);
  for (const index of available) {
    const card = state.cards[index];
    const includesSlot = requested.has(card.instanceId);
    const matches = domains[index].filter(id => (!owner || originals.get(id)?.owner === owner)
      && (requested.has(id) || includesSlot));
    if (matches.length) selected.set(index, matches);
  }
  return selected;
}

/** デッキ内の記録をそのまま使い、順序指定の場合だけ各枠との対応を確かめる。 */
export function shuffleRecordedDeck(state: GameState,
  operation: Extract<RecordedOperation, { kind: 'shuffle' }>) {
  const { player, outcome, order } = operation;
  const owner = state.players[player];
  if (owner.remainingDeckCount === null) return failDeckOperation('deck-size-unknown', player);
  const deck = state.cards.filter(card => card.location.zone === 'deck'
    && card.location.player === player);
  const ids = order ? [...order.knownTop, ...order.unordered, ...order.knownBottom] : [];
  const unresolved = checkRecordedReferences(state, ids, ['order']);
  if (unresolved) return unresolved;
  const invalid = () => failDeckOperation('shuffle-order-invalid', player, ['order']);
  const hasFullOrder = !order || (ids.length === deck.length && new Set(ids).size === ids.length);
  if (deck.length !== owner.remainingDeckCount || !hasFullOrder) return invalid();
  if (outcome === 'unknown' && order && (order.knownTop.length
    || order.knownBottom.length
    || deck.some(card => !ids.includes(card.instanceId)))) return invalid();
  if (outcome === 'sampled' && operation.order.unordered.length > 1) return invalid();
  if (outcome !== 'unknown' && ids.some(id => {
    const { slots } = resolveRecordedReference(state, id);
    return slots.length !== 1 || !deck.includes(state.cards[slots[0]]);
  })) return invalid();
  const handle = (id: InstanceId) =>
    state.cards[resolveRecordedReference(state, id).slots[0]].instanceId;
  const hidden = { knownTop: [], knownBottom: [], unordered: deck.map(card => card.instanceId) };
  const recorded = outcome === 'unknown' || !order ? hidden
    : { knownTop: order.knownTop.map(handle), unordered: order.unordered.map(handle),
      knownBottom: order.knownBottom.map(handle) };
  const positions = [...recorded.knownTop, ...recorded.unordered, ...recorded.knownBottom];
  if (new Set(positions).size !== deck.length) return invalid();
  const inDeck = new Set(hidden.unordered);
  state.cards = state.cards.map(card =>
    inDeck.has(card.instanceId) ? { ...card, knownTo: [] } : card);
  state.players[player] = { ...owner, recordedDeckOrder: recorded,
    deckKnowledgeByViewer: { self: hidden, opponent: hidden } };
}
