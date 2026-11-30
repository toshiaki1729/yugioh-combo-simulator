import type { Catalog } from '../catalog/definitions';
import { DEFAULT_COPY_LIMIT } from '../deck/deck';
import { deckSections } from '../deck/deckInstances';
import type { InstanceId } from '../identifiers';
import type { BranchPremise } from '../route/route';
import { routeMessages } from '../route/routeMessages';
import { extraDeckTypes, matchCardAttributes, readCardProperties } from './cardProperties';
import type { GameState } from './gameState';
import { getCandidates } from './instanceAssignments';
import { getLayouts, restrictOriginalToSlots } from './identityLayouts';

/** 登録された分も途中で名前が決まった分も、移動前の個体で一度だけ数える。 */
export function hasReachedCopyLimit(state: GameState, konamiId: number, catalog: Catalog) {
  const deck = state.players.self.registeredDeck;
  const name = catalog.cards.find(card => card.konamiId === konamiId)?.name;
  const sameName = new Set([konamiId]);
  for (const card of catalog.cards) {
    if (name && card.name === name) sameName.add(card.konamiId);
  }
  let registered = 0;
  for (const section of deckSections) {
    for (const entry of deck?.entries[section] ?? []) {
      if ('konamiId' in entry && sameName.has(entry.konamiId)) registered += entry.copies;
    }
  }
  const known = (state.identitySources ?? state.cards).filter(({ owner, identity }) =>
    owner === 'self' && identity.kind === 'known' && sameName.has(identity.konamiId));
  return Math.max(registered, known.length) >= DEFAULT_COPY_LIMIT;
}

/** 構築の確定枚数を守り、実際の履歴でデッキに残り得る無名の元個体だけを返す。 */
export function listDeckIdentityCandidates(state: GameState, konamiId: number, catalog: Catalog) {
  const deck = state.players.self.registeredDeck;
  const identity = { kind: 'known', konamiId } as const;
  if (deck?.registration !== 'partial' || deck.entries.main.some(entry => 'konamiId' in entry
    && entry.konamiId === konamiId && entry.certainty === 'exact')
    || hasReachedCopyLimit(state, konamiId, catalog)
    || !catalog.cards.some(card => card.konamiId === konamiId)
    || readCardProperties(identity, catalog).hasType(...extraDeckTypes)) return [];
  const possible = new Set<InstanceId>();
  for (const layout of getLayouts(state, 'actual')) {
    for (const [i, card] of state.cards.entries()) {
      if (card.location.zone === 'deck' && card.location.player === 'self'
        && !state.reserved.includes(card.instanceId)) {
        layout.domains[i].forEach(id => possible.add(id));
      }
    }
  }
  return (state.identitySources ?? state.cards).flatMap(source => {
    const { instanceId, owner } = source;
    return owner === 'self' && possible.has(instanceId) && !state.reserved.includes(instanceId)
      && source.identity.kind === 'anonymous'
      && matchCardAttributes(identity, source.identity.attributes, catalog) === true
      ? [instanceId] : [];
  });
}

/** 枠を動かさない選択でも、元個体が確実に自分のデッキにある場合はその所在を使う。 */
export function getCertainDeckOrigin(state: GameState, instanceId: InstanceId) {
  const original = state.identitySources?.find(row => row.instanceId === instanceId);
  if (original?.identity.kind !== 'known') return;
  const possible = state.cards.filter(card => getCandidates(card, 'actual').includes(instanceId));
  if (!possible.length || !possible.every(({ location }) => location.zone === 'deck'
    && location.player === 'self')) return;
  return { instanceId, location: { zone: 'deck', player: 'self' } } as const;
}

/** 元個体をデッキ外に置く割り当てだけを除き、デッキ内の順番や相手の観測は保つ。 */
export function assumeDeckIdentity(state: GameState,
  premise: Extract<BranchPremise, { kind: 'assumeDeckIdentity' }>, catalog: Catalog) {
  const { instanceId, konamiId, cardName } = premise;
  if (!listDeckIdentityCandidates(state, konamiId, catalog).includes(instanceId)) return;
  const identity = { kind: 'known', konamiId } as const;
  const next = { ...state, players: { ...state.players } };
  if (state.identitySources) {
    next.identitySources = state.identitySources.map(card => card.instanceId === instanceId
      ? { ...card, identity } : card);
  } else {
    next.cards = state.cards.map(card => card.instanceId === instanceId
      ? { ...card, identity } : card);
  }
  const slots = new Set(state.cards.flatMap(({ location, instanceId: slot }, i) =>
    location.zone === 'deck' && location.player === 'self' && !state.reserved.includes(slot)
      ? [i] : []));
  if (!restrictOriginalToSlots(next, 'self', instanceId, slots)) return;
  next.assumptions = [...state.assumptions, routeMessages['deck-identity-premise'](cardName)];
  return next;
}
