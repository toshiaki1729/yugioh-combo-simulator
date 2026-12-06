import { CURRENT_EVALUATOR_VERSION, getSelectionSlots, getChoiceDeckPlayer, readCardProperties,
  type Catalog, type GameState,
  type InstanceId, type RecordedChoice } from '../core';
import { listSearchOrigins } from './draftSearch';
import { listDraftCards, type EffectFrame } from './effectCandidates';
import { locate } from './draftQuestions';

type Card = GameState['cards'][number];

/** 素材の所在は召喚時に調べる。デッキの代表を選んだときも元の個体 ID を使う。 */
export function findSummonMaterial(frame: EffectFrame, id: InstanceId,
  selection: RecordedChoice | undefined, index: number) {
  const slots = getSelectionSlots(frame.state, id, frame.actor, CURRENT_EVALUATOR_VERSION);
  const current = slots.length === 1 && frame.state.cards[slots[0]];
  if (current && current.location.zone !== 'deck') return { ...current, instanceId: id };
  const origin = selection && 'cards' in selection
    && getChoiceDeckPlayer(selection.fromDeck, index);
  if (origin) {
    return listSearchOrigins(frame, { zones: ['deck'], side: origin === frame.actor
      ? 'actor' : 'other' }).get(id);
  }
  const known = listDraftCards(frame, ['hand']).find(row => row.instanceId === id);
  if (!selection || !('cards' in selection) || index >= selection.cards.length) return known;
  const choice = frame.effect.clauses.flatMap(row => row.choices)
    .find(choice => choice.key === selection.choiceKey);
  if (!choice || !('minimum' in choice) || !choice.selector.zones.includes('deck')) return known;
  return origin === null || (known && choice.selector.zones.length > 1) ? known
    : listSearchOrigins(frame, choice.selector).get(id);
}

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
