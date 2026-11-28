import { readCardProperties, type Catalog, type GameState, type InstanceId } from '../core';
import { locate } from './draftQuestions';

type Card = GameState['cards'][number];

/** 場から墓地に送る素材は、ペンデュラムなら表側のエクストラデッキに置く。 */
export function getReleasedMaterialDestination(card: Card, catalog: Catalog) {
  const player = card.owner!;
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
  return attached.map(card => ({ kind: 'move', card: locate(card), cause: 'rule', reason: 'send',
    to: { zone: 'graveyard', player: card.owner! } } as const));
}
