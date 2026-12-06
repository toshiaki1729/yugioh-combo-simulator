import { CURRENT_EVALUATOR_VERSION, getSelectionSlots, getChoiceDeckPlayer,
  type InstanceId, type RecordedChoice } from '../core';
import { listSearchOrigins } from './draftSearch';
import { listDraftCards, type EffectFrame } from './effectCandidates';

export { getReleasedMaterialDestination, listAttachedMaterials, releaseAttachedMaterials }
  from '../core';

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
