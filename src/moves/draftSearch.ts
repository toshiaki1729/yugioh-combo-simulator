import { confirmDeckSelection, confirmHiddenSelection, getCandidates, getHiddenOrigin,
  type GameState, type InstanceId, type LocatedCard, type Player, type Selector } from '../core';
import { readSide } from './draftPlacement';
import { draftProblem, pick, readSelection, stopDraft } from './draftQuestions';
import type { DraftCandidate, DraftFrame, Walk } from './draftTypes';
import { checkDraftSelector, listDraftCards, listSelectorCandidates,
  type SelectorFrame } from './effectCandidates';
import { getDeckPresenceProblem, pickRegisteredCopies, type DeckSelection, type OriginKind,
  type Row } from './draftDeckCopies';
import { getDeckSearchCatalog, offerDeckIdentity } from './draftDeckIdentity';

function isNameSearch(frame: SelectorFrame, selector: Selector) {
  return frame.legend.destination === 'hand' || !!selector.konamiIds?.length
    || !!selector.excludedKonamiIds?.length || selector.relation === 'declaredName';
}

function isCurrentSlot(state: GameState, id: InstanceId) {
  return state.identitySources !== undefined && !state.identitySources.some(row =>
    row.instanceId === id);
}

/** 名前を決めない枠も元個体も、記録時と同じ所在の照合を使う。 */
export function* checkSearchOrigin(frame: DraftFrame & { actor: Player },
  card: Pick<Origin, 'instanceId' | 'location' | 'identity'>): Walk<void> {
  if (card.location.zone !== 'deck') return;
  const result = confirmDeckSelection(frame.state, card.location.player, [card.instanceId],
    frame.session.catalog, frame.actor);
  if (!result.ok) return yield* stopDraft({ ...result.diagnostic, status: result.status });
}

/** 不明のドロー後も、デッキにあり得る元の個体を名前と所在の組で指定できる。 */
export function listSearchOrigins(frame: SelectorFrame, selector: Selector,
  available = listDraftCards(frame, selector.zones.includes('hand') ? ['hand'] : [])) {
  const { state, actor } = frame;
  const origins = new Map((state.identitySources ?? state.cards).map(card =>
    [card.instanceId, card]));
  const copies = new Map<InstanceId, GameState['cards'][number]>();
  const canSelectSlot = !isNameSearch(frame, selector);
  for (const slot of state.cards) {
    const { location } = slot;
    if (location.zone !== 'deck' || (selector.side !== 'either'
      && (location.player === actor) !== (selector.side === 'actor'))) continue;
    const isAnonymousSlot = slot.identity.kind === 'anonymous' || !origins.has(slot.instanceId);
    if (canSelectSlot && (frame.legend.byHand || isAnonymousSlot)
      && !checkDraftSelector(frame, selector, slot)) {
      copies.set(slot.instanceId, slot);
    }
    for (const id of getCandidates(slot, 'actual')) {
      const original = origins.get(id)!;
      if (original.identity.kind === 'known' || (original.identity.kind === 'anonymous'
        && Object.keys(original.identity.attributes).length)) {
        copies.set(id, { ...slot, ...original, location });
      }
    }
  }
  for (const card of state.cards) {
    if (!card.countsOnly && card.location.zone !== 'deck'
      && selector.zones.includes(card.location.zone)) {
      copies.set(card.instanceId, card);
    }
  }
  for (const card of available) {
    if (card.location.zone === 'hand' && selector.zones.includes('hand')
      && !copies.has(card.instanceId)) copies.set(card.instanceId, card);
  }
  return copies;
}

/** 同じ元個体を手札とデッキの両方で選べるときは、回答ごとに所在を保つ。 */
export function listSearchOptions(frame: SelectorFrame, selector: Selector) {
  const hasHand = selector.zones.includes('hand');
  const available = listDraftCards(frame, hasHand ? ['hand'] : []);
  const origins = listSearchOrigins(frame, selector, available);
  const byAnswer = new Map<string, Origin>(origins);
  const otherHands = hasHand ? available.filter(card => card.location.zone === 'hand'
    && origins.get(card.instanceId)?.location.zone === 'deck') : [];
  const handRows = listSelectorCandidates(frame, selector, otherHands).map((row, i) => {
    const id = JSON.stringify(['hand', row.id]);
    byAnswer.set(id, otherHands[i]);
    return { ...row, id };
  });
  return { origins, byAnswer, handRows };
}

type Origin = GameState['cards'][number];
function* chooseNamedCopies(frame: SelectorFrame, selector: Selector, kind: OriginKind,
  rows: readonly Row[], origins: Map<InstanceId, Origin>, konamiId: number,
  minimum: number, maximum: number, subjectSelector?: Selector): Walk<DeckSelection> {
  let player = readSide(frame.actor, selector.side === 'other' ? 'other' : 'actor');
  if (selector.side === 'either') {
    const players = ['self', 'opponent'] as const;
    const decks = players.filter(id => frame.state.players[id].registeredDeck
      || frame.state.cards.some(({ location }) => location.zone === 'deck'
        && location.player === id));
    if (frame.legend.byHand && decks.length === 1) player = decks[0];
    else player = (yield* pick(frame, 'recipient', players.map(id => ({ id }))))[0].id;
  }
  const catalog = getDeckSearchCatalog(frame.session, konamiId);
  let problem = getDeckPresenceProblem(frame, konamiId, player, catalog);
  const copies = rows.filter(row => {
    const { identity, location } = origins.get(row.id)!;
    return identity.kind === 'known' && identity.konamiId === konamiId
      && location.zone === 'deck' && location.player === player
      && !isCurrentSlot(frame.state, row.id);
  });
  if (kind === 'operand' && frame.legend.action === 'reveal' && copies.length) {
    const selected = copies.length === 1 ? copies : yield* pick(frame, kind, copies);
    return { cards: selected.map(row => row.id) };
  }
  let result: DeckSelection = { cards: [] };
  if (!problem) {
    result = yield* pickRegisteredCopies(frame, kind, copies, player, konamiId, minimum, maximum);
    if (!result.cards.length) return result;
    problem = getDeckPresenceProblem(frame, konamiId, player, catalog, result.cards);
  }
  const selected = result.cards;
  while (player === 'self' && problem?.code === 'deck-presence-unknown'
    && selected.length < maximum) {
    const isOptional = selected.length > 0 && selected.length >= minimum;
    const copy = yield* offerDeckIdentity(frame, konamiId, selector, problem, catalog,
      isOptional, subjectSelector);
    if (!copy) break;
    selected.push(copy);
    problem = getDeckPresenceProblem(frame, konamiId, player, catalog, selected);
  }
  if (!selected.length && problem) return yield* stopDraft(problem);
  if (selected.length < minimum) return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
  const checked = confirmDeckSelection(frame.state, player, selected, frame.session.catalog,
    frame.actor);
  if (!checked.ok) return yield* stopDraft({ ...checked.diagnostic, status: checked.status });
  frame.state = checked.value;
  return { cards: selected, fromDeck: player };
}

/** 選んだ時点の所在を確かめてから、後の節が使う代表を固定する。 */
export function* confirmDirectSelection<T extends LocatedCard>(frame: SelectorFrame,
  selected: readonly T[]): Walk<DeckSelection & { selected: readonly T[] }> {
  const cards = selected.map(card => card.instanceId);
  const players = selected.map(({ location }) => location.zone === 'deck' ? location.player : null);
  const first = players[0];
  const fromDeck = first && players.every(player => player === first) ? first : players;
  const origins = selected.map(card => getHiddenOrigin(card.location));
  const result = confirmHiddenSelection(frame.state, origins, cards, frame.session.catalog,
    frame.actor);
  if (!result.ok) return yield* stopDraft({ ...result.diagnostic, status: result.status });
  frame.state = result.value;
  return { cards, fromDeck, selected };
}

/** デッキは名前から個体を選べる。種類の判明した無名枠と他の領域は個体を直接指定する。 */
export function* pickDeckCards(frame: SelectorFrame, selector: Selector,
  kind: OriginKind, minimum: number, maximum: number,
  subjectSelector?: Selector): Walk<DeckSelection & { selected: readonly Origin[] }> {
  const initial = frame.state;
  const { origins, byAnswer, handRows } = listSearchOptions(frame, selector);
  const needsName = isNameSearch(frame, selector);
  const hasBoardSlots = frame.legend.byHand && !needsName;
  const rows = listSelectorCandidates(frame, selector, [...origins.values()]).filter(row => {
    const card = origins.get(row.id)!;
    if (hasBoardSlots) return true;
    const isUnnamedSlot = card.identity.kind === 'anonymous' && !needsName;
    if (card.location.zone === 'deck' && (isUnnamedSlot || isCurrentSlot(frame.state, row.id))) {
      if (needsName || row.diagnostic) return false;
      return !subjectSelector || (!isNameSearch(frame, subjectSelector)
        && !checkDraftSelector(frame, subjectSelector, card));
    }
    return card.location.zone !== 'deck' || card.identity.kind === 'known'
      || (!needsName || (selector.attributes && row.match === 'matches'));
  });
  const named = ({ konamiId, name }: { konamiId: number; name: string }) =>
    ({ id: String(konamiId), konamiId, label: name });
  const names = new Map<number, DraftCandidate>();
  const direct = rows.filter(row => {
    const { identity, location } = origins.get(row.id)!;
    if (identity.kind !== 'known' || location.zone !== 'deck'
      || isCurrentSlot(frame.state, row.id)) return true;
    if (row.match === 'matches') {
      names.set(identity.konamiId, named({ konamiId: identity.konamiId, name: row.label }));
    }
    return hasBoardSlots || (!!selector.attributes && !needsName && selector.zones.length === 1);
  });
  const search = frame.searchCards;
  const fork = frame.choiceFork;
  const replacesChoice = fork && frame.legend.clauseKey === fork.clause.clauseKey
    && frame.legend.choiceKey === fork.choice.choiceKey;
  const byName = !replacesChoice && (!!search || selector.zones.length > 1)
    && maximum === 1 && minimum === 1;
  const candidates = byName ? [...names.values(), ...direct] : rows.map(row => {
    const { location } = origins.get(row.id)!;
    if (!replacesChoice || row.diagnostic || location.zone !== 'deck') return row;
    const checked = confirmDeckSelection(frame.state, location.player, [row.id],
      frame.session.catalog, frame.actor);
    return checked.ok ? row : { ...row, diagnostic: { ...checked.diagnostic,
      status: checked.status } };
  });
  const offered = [...candidates, ...handRows];
  const questionKind = byName && !direct.length && !handRows.length ? 'searchName' : kind;
  const answer = yield { ...frame.legend, kind: questionKind,
    minimum, maximum, candidates: offered, names: [...names.values()],
    ...(search && { search: (text: string) => search(text).map(named) }) };
  if (answer.kind === 'name') {
    const result = yield* chooseNamedCopies(frame, selector, kind, rows, origins, answer.konamiId,
      minimum, maximum, subjectSelector);
    const current = frame.state === initial ? origins : listSearchOrigins(frame, selector);
    return { ...result, selected: result.cards.map(id => current.get(id)!) };
  }
  const picked = yield* readSelection(frame, answer, [...(byName ? direct : rows), ...handRows],
    minimum, maximum);
  const selected = picked.map(row => byAnswer.get(row.id)!);
  if (kind === 'operand' && frame.legend.action === 'reveal') {
    return { cards: selected.map(card => card.instanceId), selected };
  }
  return yield* confirmDirectSelection(frame, selected);
}
