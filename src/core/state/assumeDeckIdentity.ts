import type { Catalog } from '../catalog/definitions';
import { DEFAULT_COPY_LIMIT } from '../deck/deck';
import { findRuleNameGroup, getCopyLimit } from '../deck/copyRules';
import { deckSections } from '../deck/deckInstances';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from '../history/history';
import type { InstanceId } from '../identifiers';
import type { BranchPremise } from '../route/route';
import { routeMessages } from '../route/routeMessages';
import { extraDeckTypes, matchCardAttributes, readCardProperties } from './cardProperties';
import { checkMainDeckLocation } from '../operations/checkMainDeckLocation';
import type { GameState } from './gameState';
import { getCandidates } from './instanceAssignments';
import { getLayouts, restrictOriginalToSlots } from './identityLayouts';
import { getRecordedOriginals, updateRecordedCards } from './recordedCards';

/** 登録された分も途中で名前が決まった分も、移動前の個体で一度だけ数える。 */
export function getDeckCopyBudget(state: GameState, konamiId: number, catalog: Catalog,
  evaluator = CURRENT_EVALUATOR_VERSION, usesRegisteredCount = true) {
  const deck = state.players.self.registeredDeck;
  const current = isEvaluatorAtLeast(evaluator, '7');
  const context = current ? state.rulesContext : undefined;
  const group = findRuleNameGroup(context, konamiId);
  const name = catalog.cards.find(card => card.konamiId === konamiId)?.name;
  const sameName = new Set(group ? [group.nameId, ...group.aliases.map(row => row.konamiId)]
    : [konamiId, ...catalog.cards.filter(card => name && card.name === name)
      .map(card => card.konamiId)]);
  let registered = 0;
  for (const section of deckSections) {
    for (const entry of deck?.entries[section] ?? []) {
      if ('konamiId' in entry && sameName.has(entry.konamiId)) registered += entry.copies;
    }
  }
  const known = (state.identitySources ?? state.cards).filter(({ owner, identity }) =>
    owner === 'self' && identity.kind === 'known' && sameName.has(identity.konamiId));
  const used = usesRegisteredCount || current ? Math.max(registered, known.length) : known.length;
  const limit = current ? getCopyLimit(context, konamiId) : DEFAULT_COPY_LIMIT;
  return Math.max(0, limit - used);
}

/** 同名グループの上限を使い切ったか確認する。 */
export function hasReachedCopyLimit(state: GameState, konamiId: number, catalog: Catalog,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  return getDeckCopyBudget(state, konamiId, catalog, evaluator) === 0;
}

/** 構築の確定枚数を守り、実際の履歴でデッキに残り得る無名の元個体だけを返す。 */
export function listDeckIdentityCandidates(state: GameState, konamiId: number, catalog: Catalog,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const deck = state.players.self.registeredDeck;
  const identity = { kind: 'known', konamiId } as const;
  const current = isEvaluatorAtLeast(evaluator, '7');
  const wasExtraDeckMonster = !current
    && readCardProperties(identity, catalog).hasType(...extraDeckTypes);
  if (deck?.registration !== 'partial' || deck.entries.main.some(entry => 'konamiId' in entry
    && entry.konamiId === konamiId && entry.certainty === 'exact')
    || hasReachedCopyLimit(state, konamiId, catalog, evaluator)
    || !catalog.cards.some(card => card.konamiId === konamiId) || wasExtraDeckMonster) return [];
  const possible = new Set<InstanceId>();
  const deckSlots = state.cards.flatMap((card, index) =>
    card.location.zone === 'deck' && card.location.player === 'self'
      && !state.reserved.includes(card.instanceId) ? [index] : []);
  if (current) {
    deckSlots.flatMap(index => getRecordedOriginals(state.cards[index]))
      .forEach(id => possible.add(id));
  } else {
    for (const layout of getLayouts(state, 'actual')) {
      for (const index of deckSlots) layout.domains[index].forEach(id => possible.add(id));
    }
  }
  return (state.identitySources ?? state.cards).flatMap(source => {
    const { instanceId, owner } = source;
    const location = { zone: 'deck', player: 'self' } as const;
    return owner === 'self' && possible.has(instanceId) && !state.reserved.includes(instanceId)
      && source.identity.kind === 'anonymous'
      && matchCardAttributes(identity, source.identity.attributes, catalog) === true
      && (!current || !checkMainDeckLocation(state, { instanceId, identity, location }, catalog))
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
  premise: Extract<BranchPremise, { kind: 'assumeDeckIdentity' }>, catalog: Catalog,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const { instanceId, konamiId, cardName } = premise;
  if (!listDeckIdentityCandidates(state, konamiId, catalog, evaluator).includes(instanceId)) return;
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
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const domains = next.cards.map((card, index) => {
      const ids = getRecordedOriginals(card);
      return slots.has(index) ? ids : ids.filter(id => id !== instanceId);
    });
    if (domains.some(row => !row.length)) return;
    updateRecordedCards(next, domains);
  } else if (!restrictOriginalToSlots(next, 'self', instanceId, slots)) return;
  next.assumptions = [...state.assumptions, routeMessages['deck-identity-premise'](cardName)];
  return next;
}
