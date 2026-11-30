import type { Catalog, Selector } from '../catalog/definitions';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import { failResponse } from './responseMessages';
import { listSelectionCards } from '../state/hiddenSelectionCandidates';
import { confirmHiddenSelection, getHiddenOrigin } from '../state/confirmDeckSelection';
import { checkSelectedCard } from './selectedCard';
import { findHiddenZone } from './evaluateConditions';
import { getActivationSource, getRespondedLink } from './responseBinding';
import type { OperationFailure } from '../operations/operationMessages';

type Card = GameState['cards'][number];

/** 選ぶ側が所在を確かめられる個体から、指定枚数を同時に選ぶ。 */
export function selectResponseCards(state: GameState, selector: Selector, minimum: number,
  catalog: Catalog, link: ChainLink, requiresSource = false) {
  const trigger = getActivationSource(state, getRespondedLink(state, link)) ?? null;
  const selected: Card[] = [];
  const possible: OperationFailure[] = [];
  for (const card of listSelectionCards(state, catalog, link.actor, selector.zones)) {
    if (requiresSource && card.instanceId !== link.source.instanceId) continue;
    const { location } = card;
    if (!selector.zones.includes(location.zone)) continue;
    const origin = getHiddenOrigin(location);
    let issue = checkSelectedCard(state, selector, card.instanceId, catalog, link.actor,
      link.source, origin ? card : undefined, undefined, trigger, !!origin);
    if (!issue && origin) {
      const proven = confirmHiddenSelection(state, [origin], [card.instanceId], catalog,
        link.actor);
      if (!proven.ok) issue = proven;
    }
    if (!issue) selected.push(card);
    else if (issue.status === '情報不足') possible.push(issue);
  }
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
