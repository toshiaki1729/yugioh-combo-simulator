import type { Catalog } from '../catalog/definitions';
import type { InstanceId } from '../identifiers';
import { readCardProperties } from '../state/cardProperties';
import type { GameState } from '../state/gameState';
import { CURRENT_EVALUATOR_VERSION } from '../history/history';
import { matchesOccurrence } from '../state/locations';

type Card = GameState['cards'][number];

/** 場から墓地に送る素材は、ペンデュラムなら表側のエクストラデッキに置く。 */
export function getReleasedMaterialDestination(card: Card, catalog: Catalog, state?: GameState) {
  const player = card.owner!;
  const { instanceId, location } = card;
  if ('occurrenceId' in location && state?.banishOnDeparture?.some(occurrence =>
    matchesOccurrence(occurrence, { instanceId, occurrenceId: location.occurrenceId },
      CURRENT_EVALUATOR_VERSION))) {
    return { zone: 'banished', face: 'up', player } as const;
  }
  if ('occurrenceId' in card.location && readCardProperties(card.identity, catalog)
    .hasType('pendulum')) return { zone: 'extra', face: 'up', player } as const;
  return { zone: 'graveyard', player } as const;
}

/** 選んだモンスターの現在の登場に付いている素材だけを引き継ぐ。 */
export function listAttachedMaterials(state: GameState, selected: readonly InstanceId[]) {
  const hosts = new Map(state.cards.filter(card => selected.includes(card.instanceId))
    .map(card => [card.instanceId, card.location]));
  return state.cards.filter(({ instanceId, location }) => {
    if (location.zone !== 'material' || hosts.has(instanceId)) return false;
    const host = hosts.get(location.host.instanceId);
    return host && 'occurrenceId' in host && host.occurrenceId === location.host.occurrenceId;
  });
}

/** 素材を引き継がない召喚では、重ね先が場を離れる前にその素材を墓地へ送る。 */
export function releaseAttachedMaterials(attached: readonly Card[]) {
  return attached.map(({ instanceId, location, owner }) => ({ kind: 'move',
    card: { instanceId, location }, cause: 'rule', reason: 'send',
    to: { zone: 'graveyard', player: owner! } } as const));
}
