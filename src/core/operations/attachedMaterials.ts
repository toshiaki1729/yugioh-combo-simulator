import type { Catalog } from '../catalog/definitions';
import type { InstanceId } from '../identifiers';
import { readCardProperties } from '../state/cardProperties';
import { stateChecks, type GameState } from '../state/gameState';
import type { LocatedCard, Location } from '../state/cards';
import { CURRENT_EVALUATOR_VERSION } from '../history/history';
import { findFieldOccurrence, matchesOccurrence } from '../state/locations';

type Card = GameState['cards'][number];

/** 場を離れる場合の除外は、場での移動やエクシーズ素材にする場合には適用しない。 */
export function getDepartureBanishment(state: GameState | undefined,
  { instanceId, location }: LocatedCard, zone: Location['zone']) {
  if (!state?.banishOnDeparture?.length || !('occurrenceId' in location)
    || location.face !== 'up') return;
  if (!['hand', 'deck', 'graveyard', 'extra', 'banished'].includes(zone)) return;
  const occurrence = { instanceId, occurrenceId: location.occurrenceId };
  if (!state.banishOnDeparture.some(row =>
    matchesOccurrence(row, occurrence, CURRENT_EVALUATOR_VERSION))) return;
  const card = findFieldOccurrence(state, occurrence, CURRENT_EVALUATOR_VERSION);
  if (!card) return;
  state[stateChecks]?.set('departure:' + location.occurrenceId,
    { kind: 'banishOnDeparture', occurrenceId: location.occurrenceId });
  return { zone: 'banished', face: 'up', player: card.owner } as const;
}

/** 場から墓地に送る素材は、ペンデュラムなら表側のエクストラデッキに置く。 */
export function getReleasedMaterialDestination(card: Card, catalog: Catalog, state?: GameState) {
  const player = card.owner!;
  const replacement = getDepartureBanishment(state, card, 'graveyard');
  if (replacement) return replacement;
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
