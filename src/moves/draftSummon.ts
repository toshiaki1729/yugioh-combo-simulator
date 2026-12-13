import { getSummonDestinationFace, readCardProperties, type ClauseAction, type ClauseOutcome,
  type EffectClause, type FieldPlacement, type GameState, type Location } from '../core';
import { pickDestination, pickPlacement, readSide } from './draftPlacement';
import { draftProblem, locate, stopDraft } from './draftQuestions';
import type { Walk } from './draftTypes';
import { pinEffect, type EffectFrame } from './effectCandidates';
import { findSummonMaterial, getReleasedMaterialDestination, listAttachedMaterials,
  releaseAttachedMaterials } from './summonMaterials';

type Card = GameState['cards'][number];
type Operations = ClauseOutcome['operations'];
type Entry = Extract<EffectClause, { capability: 'supported' }>;

/** 召喚する個体の表示形式と、消費する素材の移動を記録する。 */
export function* buildSummon(frame: EffectFrame, entry: Entry, card: Card,
  action: Extract<ClauseAction, { kind: 'summon' }>): Walk<Operations> {
  const requirement = action.materials;
  const selection = frame.choices.find(row => row.choiceKey === requirement?.choiceKey);
  if (requirement && (!selection || !('cards' in selection))) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const ids = selection && 'cards' in selection ? selection.cards : [];
  const zones = ['monster'] as FieldPlacement['zone'][];
  if (card.location.zone === 'extra') zones.push('extraMonster');
  const player = readSide(frame.actor, action.destinationSide);
  const traits = readCardProperties(card.identity, frame.session.catalog);
  const face = action.method === 'special' && !action.treatedAs && !traits.hasType('link')
    ? undefined : 'up';
  const fixedFace = frame.procedure === 'monsterSet' ? 'down'
    : getSummonDestinationFace(action, entry.phase) ?? face;
  const effectSummon = entry.phase === 'resolution'
    ? { isLink: action.method === 'link' || action.treatedAs === 'link' || traits.isLink }
    : undefined;
  const to = yield* pickPlacement(frame, card, zones, player, fixedFace, ids,
    false, frame.procedure === 'normal' ? 'attack' : undefined, effectSummon);
  const materials = [];
  const attached = listAttachedMaterials(frame.state, ids);
  const inherited = action.method === 'xyz' && requirement?.to === 'material'
    ? attached.map(row => row.instanceId) : [];
  for (const [i, id] of [...ids, ...inherited].entries()) {
    const material = findSummonMaterial(frame, id, selection, i);
    if (!material) return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
    let target: Location;
    if (requirement!.to === 'material') {
      target = { zone: 'material', host: { instanceId: card.instanceId,
        occurrenceId: to.occurrenceId } };
    } else if (requirement!.to === 'graveyard' && material.owner) {
      target = getReleasedMaterialDestination(material, frame.session.catalog, frame.state);
    } else {
      target = yield* pickDestination(frame, material, requirement!.to, material.owner,
        requirement!.face, false, { reason: 'material', cause: 'summonMaterial' });
    }
    materials.push({ card: locate(material), to: target });
  }
  const fields = { kind: 'summon', card: locate(card), to, materials } as const;
  const cleanup = action.method === 'xyz' ? [] : releaseAttachedMaterials(attached);
  if (action.asMonster) {
    const asMonster = { cause: 'effect' as const, effect: pinEffect(frame.effect),
      clauseKey: entry.key };
    return [...cleanup, { ...fields, method: 'special', asMonster }];
  }
  if (action.treatedAs) {
    return [...cleanup, { ...fields, method: 'special', treatedAs: action.treatedAs }];
  }
  return [...cleanup, { ...fields, method: action.method }];
}
