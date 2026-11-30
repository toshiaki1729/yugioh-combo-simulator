import type { Catalog, EffectClause, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { LocatedCard } from '../state/cards';
import { checkReservedInstance } from '../operations/moveRules';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import { failResponse, responseMessages } from './responseMessages';
import { listSelectionCards } from '../state/hiddenSelectionCandidates';
import { confirmHiddenSelection, couldSelectSameCard, getHiddenOrigin }
  from '../state/confirmDeckSelection';
import { checkSelectedCard } from './selectedCard';
import { findHiddenZone } from './evaluateConditions';
import { getActivationSource, getRespondedLink } from './responseBinding';
import type { OperationFailure } from '../operations/operationMessages';

type Card = GameState['cards'][number];

/** 選ぶ側の知識で、この手札が予約した個体である可能性を調べる。 */
export function couldBeReservedHandCard(state: GameState, card: LocatedCard, actor: Player) {
  return card.location.zone === 'hand'
    && state.reserved.some(id => couldSelectSameCard(state, card.instanceId, id, actor));
}

/** 手札の発動元を使えると確かめられないときは、その個体と名前を診断に残す。 */
export function checkResponseSourceReservation(state: GameState, actor: Player,
  source: LocatedCard | undefined, cardName: string): OperationFailure | undefined {
  if (!source || !couldBeReservedHandCard(state, source, actor)) return;
  const code = 'response-source-reservation-unverified';
  return { ok: false, status: '情報不足', diagnostic: { code, path: ['source'],
    detail: source.instanceId, reason: responseMessages[code](cardName) } };
}

function listResponseCandidates(state: GameState, selector: Selector, catalog: Catalog,
  link: ChainLink, requiresSource: boolean, discard?: Selector) {
  const trigger = getActivationSource(state, getRespondedLink(state, link)) ?? null;
  const selected: Card[] = [];
  const possible: OperationFailure[] = [];
  const zones = discard ? ['hand'] as const : selector.zones;
  for (const card of listSelectionCards(state, catalog, link.actor, zones)) {
    if (requiresSource && card.instanceId !== link.source.instanceId) continue;
    const { location } = card;
    if (!selector.zones.includes(location.zone) || (discard && location.zone !== 'hand')) continue;
    if (discard && (checkReservedInstance(state, card.instanceId, ['card'], 'reserved-hand-cost')
      || couldBeReservedHandCard(state, card, link.actor))) {
      continue;
    }
    const origin = getHiddenOrigin(location);
    let issue = checkSelectedCard(state, selector, card.instanceId, catalog, link.actor,
      link.source, origin ? card : undefined, undefined, trigger, !!origin);
    if (!issue && discard && discard !== selector) {
      issue = checkSelectedCard(state, discard, card.instanceId, catalog, link.actor,
        link.source, card, undefined, trigger, true);
    }
    if (!issue && origin) {
      const proven = confirmHiddenSelection(state, [origin], [card.instanceId], catalog,
        link.actor);
      if (!proven.ok) issue = proven;
    }
    if (!issue) selected.push(card);
    else if (issue.status === '情報不足') possible.push(issue);
  }
  return { selected, possible };
}

/** 同じ節の選択と手札コストを一緒に満たす、所在が確かな支払い候補を返す。 */
export function listHandDiscardPayments(state: GameState, entry: EffectClause, catalog: Catalog,
  link: ChainLink) {
  if (entry.capability !== 'supported') return;
  const { action } = entry;
  if (action.kind !== 'move' || action.reason !== 'discard' || action.cause !== 'cost'
    || !action.selector.zones.includes('hand')) return;
  if (action.selector.relation && action.selector.relation !== 'effectSource') return;
  const choices = entry.choices.filter(choice => 'minimum' in choice);
  const [choice] = choices;
  if (choices.length > 1 || (choice && (choice.minimum !== 1 || choice.maximum !== 1))
    || (entry.subjectChoice !== undefined && entry.subjectChoice !== choice?.key)) return;
  const candidates = listResponseCandidates(state, choice?.selector ?? action.selector,
    catalog, link, false, action.selector);
  if (candidates.selected.length) return { ok: true, cards: candidates.selected } as const;
  if (choice) {
    const targets = selectResponseCards(state, choice.selector, choice.minimum, catalog, link);
    if (!targets.ok) return targets;
  }
  return candidates.possible[0] ?? failResponse('activation-cost-unverified', choice?.key
    ?? entry.key);
}

/** 選ぶ側が所在を確かめられる個体から、指定枚数を同時に選ぶ。 */
export function selectResponseCards(state: GameState, selector: Selector, minimum: number,
  catalog: Catalog, link: ChainLink, requiresSource = false) {
  const { selected, possible } = listResponseCandidates(state, selector, catalog, link,
    requiresSource);
  const hidden = !requiresSource && !selector.relation
    && findHiddenZone(state, selector, link.actor);
  const count = requiresSource && selected.length ? Math.max(1, minimum) : minimum;
  if (selected.length >= count) {
    const cards = distinctTargets(0, []);
    return cards ? { ok: true, cards } as const : failResponse('activation-target-unknown');
  }
  if (selected.length + possible.length >= count) return possible[0];
  return failResponse(hidden ? 'activation-target-unknown' : 'activation-target-missing');

  function distinctTargets(start: number, chosen: Card[]): Card[] | undefined {
    if (chosen.length === count) return chosen;
    for (let i = start; i <= selected.length - (count - chosen.length); i++) {
      const next = [...chosen, selected[i]];
      if (chosen.length && next.some(card => ['hand', 'deck'].includes(card.location.zone))) {
        const origins = next.map(card => getHiddenOrigin(card.location));
        if (!confirmHiddenSelection(state, origins, next.map(card => card.instanceId),
          catalog, link.actor).ok) continue;
      }
      const result = distinctTargets(i + 1, next);
      if (result) return result;
    }
  }
}
