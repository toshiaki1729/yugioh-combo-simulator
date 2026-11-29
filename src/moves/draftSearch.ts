import { getCandidates, getLayouts, matchCardAttributes, matchInstances, queryDeckPresence,
  type GameState, type InstanceId, type Player, type Selector } from '../core';
import { getBoardCardName } from './board';
import { readSide } from './draftPlacement';
import { draftProblem, findDraftCardName, pick, readSelection, stopDraft } from './draftQuestions';
import type { DraftCandidate, DraftFrame, Walk } from './draftTypes';
import { checkDraftSelector, listSelectorCandidates, type SelectorFrame } from './effectCandidates';
import { moveMessages } from './moveMessages';

function isNameSearch(frame: SelectorFrame, selector: Selector) {
  return frame.legend.destination === 'hand' || !!selector.konamiIds?.length
    || !!selector.excludedKonamiIds?.length || selector.relation === 'declaredName';
}

function isCurrentSlot(state: GameState, id: InstanceId) {
  return state.identitySources !== undefined && !state.identitySources.some(row =>
    row.instanceId === id);
}

/** 選択時と移動直前の盤面で、指定した名前がデッキに残るかを照合する。 */
export function* checkDeckPresence(frame: DraftFrame & { actor: Player }, konamiId: number,
  player: Player): Walk<void> {
  const { catalog } = frame.session;
  const name = findDraftCardName(frame.session, konamiId);
  if (!name) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  const result = queryDeckPresence(frame.state, konamiId, catalog, player, frame.actor, name);
  if (result.presence === 'present') return;
  if (result.presence === 'undetermined') {
    const registered = frame.state.players[player].registeredDeck?.entries.main
      .some(entry => 'konamiId' in entry && entry.konamiId === konamiId);
    return yield* stopDraft({ ...result.diagnostic, status: result.status,
      reason: result.diagnostic.reason + (registered ? '' : moveMessages.deckRegistrationHint) });
  }
  return yield* stopDraft({ code: 'deck-card-absent', status: '条件を満たさない',
    detail: String(konamiId), path: ['players', player], reason: moveMessages.deckAbsent(name) });
}

/** 名前のない登録枠は、同じ既知属性の枠がすべてデッキ外にあり得るかで確かめる。 */
export function* checkSearchOrigin(frame: DraftFrame & { actor: Player },
  card: Pick<Origin, 'instanceId' | 'location' | 'identity'>): Walk<void> {
  const { identity, location } = card;
  if (location.zone !== 'deck' || isCurrentSlot(frame.state, card.instanceId)) return;
  if (identity.kind === 'known') return yield* checkDeckPresence(frame, identity.konamiId,
    location.player);
  if (identity.kind !== 'anonymous') return yield* stopDraft(draftProblem(frame,
    'draft-answer-invalid'));
  const { state, actor, session } = frame;
  const copies = (state.identitySources ?? state.cards).filter(row => row.identity.kind
    === 'anonymous' && matchCardAttributes(row.identity, identity.attributes, session.catalog)
    && matchCardAttributes(identity, row.identity.attributes, session.catalog));
  const ids = new Set(copies.map(row => row.instanceId));
  const layouts = state.limitedViews?.includes(actor)
    ? [state.cards.map(slot => getCandidates(slot, actor))]
    : getLayouts(state, actor).map(layout => layout.domains);
  const mayBeAbsent = layouts.some(domains => matchInstances(domains.map((candidates, i) => {
    const slot = state.cards[i].location;
    return slot.zone === 'deck' && slot.player === location.player
      ? candidates.filter(id => !ids.has(id)) : candidates;
  })));
  if (mayBeAbsent) return yield* stopDraft({ code: 'deck-presence-unknown', status: '情報不足',
    path: ['players', location.player], detail: card.instanceId,
    reason: moveMessages.deckSlotUnknown(getBoardCardName(session, identity)) });
}

/** 不明のドロー後も、デッキにあり得る元の個体を名前と所在の組で指定できる。 */
export function listSearchOrigins(frame: SelectorFrame, selector: Selector) {
  const { state, actor } = frame;
  const origins = new Map((state.identitySources ?? state.cards).map(card =>
    [card.instanceId, card]));
  const copies = new Map<InstanceId, GameState['cards'][number]>();
  const canSelectSlot = !isNameSearch(frame, selector);
  for (const slot of state.cards) {
    const { location } = slot;
    if (location.zone !== 'deck' || (selector.side !== 'either'
      && (location.player === actor) !== (selector.side === 'actor'))) continue;
    if (canSelectSlot && (frame.legend.byHand || !origins.has(slot.instanceId))
      && !checkDraftSelector(frame, selector, slot)) {
      copies.set(slot.instanceId, slot);
    }
    for (const id of getCandidates(slot, actor)) {
      const original = origins.get(id)!;
      if (original.identity.kind === 'known' || (original.identity.kind === 'anonymous'
        && Object.keys(original.identity.attributes).length)) {
        copies.set(id, { ...slot, ...original, location });
      }
    }
  }
  for (const card of state.cards) {
    if (card.location.zone !== 'deck' && selector.zones.includes(card.location.zone)) {
      copies.set(card.instanceId, card);
    }
  }
  return copies;
}

type Origin = GameState['cards'][number];
type OriginKind = 'cards' | 'operand' | 'targets';
type Row = ReturnType<typeof listSelectorCandidates>[number];

function* chooseNamedCopies(frame: SelectorFrame, selector: Selector, kind: OriginKind,
  rows: readonly Row[], origins: Map<InstanceId, Origin>, konamiId: number,
  minimum: number, maximum: number): Walk<Row[]> {
  let player = readSide(frame.actor, selector.side === 'other' ? 'other' : 'actor');
  if (selector.side === 'either') {
    const players = ['self', 'opponent'] as const;
    const decks = players.filter(id => frame.state.players[id].registeredDeck
      || frame.state.cards.some(({ location }) => location.zone === 'deck'
        && location.player === id));
    if (frame.legend.byHand && decks.length === 1) player = decks[0];
    else player = (yield* pick(frame, 'recipient', players.map(id => ({ id }))))[0].id;
  }
  yield* checkDeckPresence(frame, konamiId, player);
  const copies = rows.filter(row => {
    const { identity, location } = origins.get(row.id)!;
    return identity.kind === 'known' && identity.konamiId === konamiId
      && location.zone === 'deck' && location.player === player
      && !isCurrentSlot(frame.state, row.id);
  });
  if (copies.length === 1 && minimum === 1 && !copies[0].diagnostic) return copies;
  return yield* pick(frame, kind, copies, minimum, Math.min(maximum, copies.length));
}

/** デッキは名前から個体を選べる。種類の判明した無名枠と他の領域は個体を直接指定する。 */
export function* pickDeckCards(frame: SelectorFrame, selector: Selector,
  kind: OriginKind, minimum: number, maximum: number,
  subjectSelector?: Selector): Walk<InstanceId[]> {
  const origins = listSearchOrigins(frame, selector);
  const needsName = isNameSearch(frame, selector);
  const hasBoardSlots = frame.legend.byHand && !needsName;
  const rows = listSelectorCandidates(frame, selector, [...origins.values()]).filter(row => {
    const card = origins.get(row.id)!;
    if (hasBoardSlots) return true;
    if (card.location.zone === 'deck' && isCurrentSlot(frame.state, row.id)) {
      if (!selector.attributes && !subjectSelector?.attributes) return false;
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
  const candidates = byName ? [...names.values(), ...direct] : rows;
  const answer = yield { ...frame.legend, kind: byName && !direct.length ? 'searchName' : kind,
    minimum, maximum, candidates, names: [...names.values()],
    ...(search && { search: (text: string) => search(text).map(named) }) };
  if (answer.kind === 'name') {
    const copies = yield* chooseNamedCopies(frame, selector, kind, rows, origins, answer.konamiId,
      minimum, maximum);
    return copies.map(row => row.id);
  }
  const selected = yield* readSelection(frame, answer, byName ? direct : rows, minimum, maximum);
  for (const row of selected) yield* checkSearchOrigin(frame, origins.get(row.id)!);
  return selected.map(row => row.id);
}
