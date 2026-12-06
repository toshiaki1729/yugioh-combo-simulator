import type { InstanceId, Player } from '../identifiers';
import type { CardIdentity } from './cards';
import type { DeckKnowledge } from '../operations/operations';
import { issuedDeckSlots, type GameState } from './gameState';
import { getCandidates } from './instanceAssignments';

type Card = GameState['cards'][number];

/** 元個体と、未確定の結果が指す候補を記録から読む。 */
export function getRecordedOriginals(card: Card) {
  return getCandidates(card, 'actual');
}

/** デッキへ戻す時点に記録されていた候補を読む。 */
export function getRetiredResultOriginals(state: GameState, id: InstanceId) {
  return state.retiredResultOrigins?.find(entry => entry.resultId === id)?.originals;
}

/** 今の枠を指している結果だけを読む。 */
export function getSlotResultIds(state: GameState, card: Card) {
  if (card.recordedAliases) return card.recordedAliases;
  const id = card.instanceId;
  const isLegacyResult = !state.recordedState && state.identitySources
    && !id.startsWith('instance:slot:')
    && !state.identitySources.some(original => original.instanceId === id);
  return isLegacyResult ? [id] : [];
}

/** 戻した枠から結果への参照を外し、その時点の候補だけを保存する。 */
export function retireReturnedResults(state: GameState, card: Card, player: Player) {
  const retired = state.retiredDeckResults ?? [];
  const ids = getSlotResultIds(state, card).filter(id => !retired.includes(id));
  if (!ids.length) return;
  const previous = state.cards;
  const position = previous.indexOf(card);
  const [resultId] = ids;
  const isProvenReturn = ids.length === 1 && findRecordedSlots(state, resultId).length === 1;
  const history = ids.map(resultId => ({ resultId, originals: [...new Set(
    findRecordedSlots(state, resultId).flatMap(index => getRecordedOriginals(previous[index])),
  )] }));
  state.retiredDeckResults = [...retired, ...ids];
  state.retiredResultOrigins = [...state.retiredResultOrigins ?? [], ...history];
  updateRecordedCards(state, previous.map(getRecordedOriginals));
  if (isProvenReturn) {
    const recordedSlotOrigin = { resultId, candidates: [...getRecordedOriginals(card)].sort(),
      returned: true };
    state.cards = state.cards.map((entry, index) =>
      index === position ? { ...entry, recordedSlotOrigin } : entry);
  }
  refreshRecordedOrder(state, player, previous);
}

/** デッキ側の不明な枠も、名前を決める必要がある元の結果までたどる。 */
export function listUnnamedRecords(state: GameState, slots: ReadonlySet<InstanceId>) {
  const issued = new Set(state.recordedDeckActions?.flatMap(action => action.results));
  const results = state.cards.flatMap(card => {
    const ids = card.recordedAliases?.filter(id => issued.has(id)) ?? [];
    return ids.map(id => ({ id, candidates: getRecordedOriginals(card) }));
  });
  return [...slots].flatMap(id => {
    const card = state.cards.find(row => row.instanceId === id);
    if (!card || issued.has(id)) return [id];
    const origin = card.recordedSlotOrigin?.resultId;
    if (origin && card.recordedSlotOrigin?.returned && issued.has(origin)) return [origin];
    const affected = results.flatMap(result =>
      getRecordedOriginals(card).some(candidate => result.candidates.includes(candidate))
        ? [result.id] : []);
    return affected.length ? affected : [id];
  });
}

/** 以前の結果 ID と元個体 ID を、現在の盤面の枠に結び付ける。 */
function findRecordedSlots(state: GameState, id: InstanceId) {
  return state.cards.flatMap((card, index) =>
    card.instanceId === id || getRecordedOriginals(card).includes(id)
      || card.recordedAliases?.includes(id) ? [index] : []);
}

/** 所在で候補を絞る前に、元個体と、その時点で一枚を指す記録を区別する。 */
export function resolveRecordedReference(state: GameState, id: InstanceId) {
  const slots = findRecordedSlots(state, id).filter(index => !state.cards[index].countsOnly);
  if ((state.identitySources ?? state.cards).some(card => card.instanceId === id)) {
    return { kind: 'original', slots, originals: [id] } as const;
  }
  const retired = state.retiredDeckResults?.includes(id);
  const originals = retired ? getRetiredResultOriginals(state, id)
    : [...new Set(slots.flatMap(index => getRecordedOriginals(state.cards[index])))];
  if (retired || slots.length > 1) return { kind: 'unknown', slots, originals } as const;
  const kind = slots.length ? 'recorded' : 'missing';
  return { kind, slots, originals } as const;
}

/** 2 つの参照が同じ枠を指し得るか、同じ枠に確定するかを返す。 */
export function compareRecordedReferences(state: GameState, left: InstanceId, right: InstanceId) {
  if (left === right) return 'same';
  const originals = state.identitySources ?? state.cards;
  if (originals.some(card => card.instanceId === left)
    && originals.some(card => card.instanceId === right)) return 'different';
  const first = resolveRecordedReference(state, left);
  const second = resolveRecordedReference(state, right);
  if (!first.slots.some(index => second.slots.includes(index))) return 'different';
  return first.slots.length === 1 && second.slots.length === 1 ? 'same' : 'possible';
}

function indexRecordedAliases(state: GameState,
  aliases: ReadonlyMap<number, readonly InstanceId[]>) {
  const retired = new Set(state.retiredDeckResults);
  const counts = new Map<InstanceId, number>();
  const references = state.cards.map((card, index) =>
    (aliases.get(index) ?? card.recordedAliases)?.filter(id => {
      if (retired.has(id)) return false;
      counts.set(id, (counts.get(id) ?? 0) + 1);
      return true;
    }));
  return { retired, counts, references };
}

/** 別の名前が残る場合は、元個体の候補のままにする。 */
export function describeRecordedIdentity(
  sources: ReadonlyMap<InstanceId, CardIdentity>, candidates: readonly InstanceId[],
): CardIdentity {
  const first = sources.get(candidates[0]);
  if (first && (candidates.length === 1 || (first.kind === 'known' && candidates.every(id => {
    const identity = sources.get(id);
    return identity?.kind === 'known' && identity.konamiId === first.konamiId;
  })))) return first;
  return { kind: 'unresolved', candidates };
}

/** 確定した元個体をほかの枠から除き、枠の表示情報を更新する。 */
export function updateRecordedCards(state: GameState, domains: readonly (readonly InstanceId[])[],
  handles: ReadonlyMap<number, InstanceId> = new Map(),
  aliases: ReadonlyMap<number, readonly InstanceId[]> = new Map(),
  drawOrigin?: Card['recordedSlotOrigin']) {
  const originals = state.identitySources ?? state.cards.flatMap(
    ({ instanceId, owner, identity }) => owner ? [{ instanceId, owner, identity }] : []);
  state.identitySources = originals;
  const sources = new Map(originals.map(row => [row.instanceId, row.identity]));
  const owners = new Map(originals.map(row => [row.instanceId, row.owner]));
  const fixed = new Set(domains.flatMap(row => row.length === 1 ? row : []));
  const targets = new Set(handles.values());
  const occupied = new Set([...state.cards.map(card => card.instanceId), ...targets]);
  const available = domains.map(domain => {
    const remaining = domain.length > 1 ? domain.filter(id => !fixed.has(id)) : domain;
    return remaining.length ? remaining : domain;
  });
  const { retired, counts, references } = indexRecordedAliases(state, aliases);
  state.cards = state.cards.map((card, index) => {
    const candidates = available[index];
    const refs = references[index];
    let instanceId = handles.get(index) ?? card.instanceId;
    let recordedSlotOrigin = instanceId === card.instanceId ? card.recordedSlotOrigin : undefined;
    if (!handles.has(index) && (sources.has(instanceId)
      && !(candidates.length === 1 && candidates[0] === instanceId)
      || targets.has(instanceId) || retired.has(instanceId) || (counts.get(instanceId) ?? 0) > 1
      || (card.recordedAliases?.includes(instanceId) && !refs?.includes(instanceId)))) {
      instanceId = `instance:recorded-slot:${index}`;
      while (occupied.has(instanceId)) instanceId = `${instanceId}:`;
      occupied.add(instanceId);
      recordedSlotOrigin = card.location.zone === 'deck' ? drawOrigin : undefined;
      const issued = state[issuedDeckSlots];
      if (issued) state[issuedDeckSlots] = new Set(issued).add(instanceId);
    }
    const firstOwner = owners.get(candidates[0]);
    const owner = firstOwner && candidates.every(id => owners.get(id) === firstOwner)
      ? firstOwner : null;
    const location = card.location.zone === 'banished' && card.location.player === null
      ? { ...card.location, player: owner } : card.location;
    return { ...card, instanceId, owner, location,
      identity: describeRecordedIdentity(sources, candidates),
      recordedAliases: refs?.length ? refs : undefined,
      ...(recordedSlotOrigin || card.recordedSlotOrigin ? { recordedSlotOrigin } : {}),
      possibleInstances: { actual: candidates, self: candidates, opponent: candidates } };
  });
  state.recordedState = true;
  delete state.layouts;
  delete state.limitedViews;
  delete state.ruleLayouts;
  delete state.resultOwners;
}

/** 記録ではシャッフル後に中身を保ち、順番だけを未確定にする。 */
export function refreshRecordedOrder(state: GameState, player: Player,
  previous = state.cards) {
  const current = state.players[player];
  const order = current.recordedDeckOrder ?? current.deckKnowledgeByViewer[player];
  const deck = state.cards.filter(card => card.location.zone === 'deck'
    && card.location.player === player).map(card => card.instanceId);
  const translation = new Map(previous.map((card, index) =>
    [card.instanceId, state.cards[index]?.instanceId]));
  const translate = (ids: readonly InstanceId[]) => ids.flatMap(id => {
    const handle = translation.get(id) ?? id;
    return deck.includes(handle) ? [handle] : [];
  });
  function translateOrder(order: DeckKnowledge): DeckKnowledge {
    const knownTop = translate(order.knownTop);
    const knownBottom = translate(order.knownBottom);
    const pinned = new Set([...knownTop, ...knownBottom]);
    return { knownTop, knownBottom, unordered: deck.filter(id => !pinned.has(id)) };
  }
  state.players[player] = { ...current, recordedDeckOrder: translateOrder(order),
    deckKnowledgeByViewer: { self: translateOrder(current.deckKnowledgeByViewer.self),
      opponent: translateOrder(current.deckKnowledgeByViewer.opponent) } };
}
