import type { Catalog, Selector } from '../catalog/definitions';
import { checkSelectedCard } from '../history/selectedCard';
import type { InstanceId } from '../identifiers';
import type { CardIdentity, FieldPlacement, LocatedCard } from '../state/cards';
import { extraDeckTypes, readCardProperties } from '../state/cardProperties';
import type { GameState } from '../state/gameState';
import { matchesLocation, matchesOccurrence, permitsMonsterForm } from '../state/locations';
import type { RecordedOperation } from './operations';
import { failOperation } from './operationMessages';
import type { ChainLink } from '../history/chain';
import { checkDirectedSelector, findEffectClause } from './effectPlacement';
import { selectLocatedInstance } from './deckObservations';
import { checkMoveRules, checkReservedInstance } from './moveRules';
import { checkRestrictions } from './restrictions';
import type { Player } from '../identifiers';
import { relocateCard } from './relocateCard';
import { isEvaluatorAtLeast } from '../history/history';
import type { ClauseOutcome } from '../history/history';
import { checkMainDeckBinding } from './checkMainDeckLocation';
import { checkMaterialRequirements } from './fusionMaterials';
import { getDepartureBanishment } from './attachedMaterials';
import { prepareSummonUsage, type SummonAuthority } from './summonPolicy';

type Summon = Extract<RecordedOperation, { kind: 'summon' }>;
const minimumSynchroMaterials = 2;

function checkMonsterTreatment(state: GameState,
  operation: Summon, treatment: NonNullable<Summon['asMonster']>, identity: CardIdentity,
  catalog: Catalog, link?: ChainLink,
) {
  const { effect, clauseKey } = treatment;
  const clause = findEffectClause(catalog, effect, clauseKey);
  const card = operation.card;
  if (!clause || clause.capability === 'unsupported') {
    return failOperation('monster-treatment-unconfirmed', card.instanceId, ['asMonster']);
  }
  const action = clause.action;
  if (action.kind !== 'summon' || action.asMonster !== 'effect'
    || !action.selector.zones.includes(card.location.zone)) {
    return failOperation('summon-type-invalid', card.instanceId, ['asMonster']);
  }
  const failure = checkDirectedSelector(state, { ...card, identity }, catalog, action.selector,
    effect, link);
  if (failure?.status === '条件を満たさない') {
    return failOperation('summon-type-invalid', card.instanceId, ['asMonster']);
  }
  return failure;
}

/** リンクモンスターかどうかで守備表示の可否が変わる。 */
export function checkEffectSummonForm(form: Pick<FieldPlacement, 'face' | 'position'>,
  { instanceId }: LocatedCard, isLink: boolean | undefined, name?: string) {
  const permits = permitsMonsterForm(form, isLink);
  if (permits === false) return failOperation('summon-position-invalid', instanceId, ['to'], name);
  if (permits === undefined) {
    const failure = failOperation('summon-link-type-unknown', instanceId, ['to', 'position'], name);
    return { ...failure, diagnostic: { ...failure.diagnostic, factKey: 'monsterTypes:link' } };
  }
}

/** 召喚元・種類・方法に必須の素材の数を、盤面を動かさず照合する。 */
export function checkSummon(state: GameState, operation: Summon, catalog: Catalog,
  link?: ChainLink, candidate?: GameState['cards'][number], checksEffectForm = false) {
  const { card, method, to, materials, treatedAs } = operation;
  const source = candidate ?? state.cards.find(entry => entry.instanceId === card.instanceId);
  if (!source || !matchesLocation(source.location, card.location)) {
    return failOperation('instance-not-in-origin', card.instanceId, ['card', 'location']);
  }
  if (card.location.zone === 'side') return failOperation('side-deck-in-duel', card.instanceId);
  const isExtraProcedure = extraDeckTypes.some(type => type === method);
  if ((to.zone !== 'monster' && to.zone !== 'extraMonster')
    || card.location.zone === 'monster' || card.location.zone === 'extraMonster'
    || (isExtraProcedure && card.location.zone !== 'extra')
    || (to.zone === 'extraMonster' && card.location.zone !== 'extra')
    || (method === 'normal' && (card.location.zone !== 'hand' || to.zone !== 'monster'))) {
    return failOperation('summon-location-invalid', card.instanceId);
  }
  if (method !== 'special' && (operation.asMonster || treatedAs)) {
    return failOperation('summon-type-invalid', card.instanceId);
  }
  if ((isExtraProcedure && !materials.length)
    || (method === 'synchro' && materials.length < minimumSynchroMaterials)) {
    return failOperation('summon-materials-missing', card.instanceId, ['materials']);
  }
  if (method === 'normal' && !state.players[to.controller].normalSummonsRemaining) {
    return failOperation('normal-summon-exhausted', card.instanceId);
  }
  const traits = readCardProperties(source.identity, catalog);
  if (checksEffectForm) {
    const binding = checkMainDeckBinding(state, source, catalog);
    if (!binding.ok) return binding;
    const failure = checkEffectSummonForm(to, card,
      method === 'link' || treatedAs === 'link' || binding.isLink);
    if (failure) return failure;
  }
  if (operation.asMonster) {
    return checkMonsterTreatment(state, operation, operation.asMonster, source.identity, catalog,
      link);
  }
  let isEligible = traits.isMonster;
  if (treatedAs || isExtraProcedure || method === 'ritual') {
    isEligible = traits.hasType(treatedAs ?? method);
  } else if (method === 'normal' && isEligible) {
    const isSpecialOnly = traits.hasType(...extraDeckTypes, 'ritual', 'special');
    isEligible = isSpecialOnly === undefined ? undefined : !isSpecialOnly;
  } else if (method === 'pendulum' && card.location.zone !== 'hand') {
    if (card.location.zone !== 'extra' || card.location.face !== 'up') {
      return failOperation('summon-location-invalid', card.instanceId);
    }
    isEligible = traits.hasType('pendulum');
  }
  if (isEligible === undefined) return failOperation('summon-type-unknown', card.instanceId);
  if (!isEligible) return failOperation('summon-type-invalid', card.instanceId);
}

/** 素材の出発元と行き先が召喚方法に合うかを照合する。 */
export function permitsMaterial(operation: Summon, material: Summon['materials'][number],
  state: GameState) {
  const { method } = operation;
  const from = material.card.location;
  const to = material.to;
  const isMonsterZone = from.zone === 'monster' || from.zone === 'extraMonster';
  const isReleased = to.zone === 'graveyard' || (to.zone === 'extra' && to.face === 'up');
  if (method === 'xyz') {
    const host = { instanceId: operation.card.instanceId, occurrenceId: operation.to.occurrenceId };
    if (to.zone !== 'material' || !matchesOccurrence(to.host, host)) return false;
    if (isMonsterZone) return true;
    // 重ねて召喚する場合は、元のモンスターの素材も新しい重ね先に移せる。
    return from.zone === 'material' && operation.materials.some(({ card }) =>
      card.instanceId === from.host.instanceId && 'occurrenceId' in card.location
      && card.location.occurrenceId === from.host.occurrenceId);
  }
  if (method === 'normal' || method === 'synchro' || method === 'link') {
    return isMonsterZone && (isReleased || (to.zone === 'banished'
      && !!getDepartureBanishment(state, material.card, to.zone)));
  }
  return to.zone !== 'material';
}

function applySummonMaterials(state: GameState, operation: Summon, catalog: Catalog,
  actor: Player, evaluator: string, isManualFusion: boolean) {
  const { card, to, materials } = operation;
  const host = { instanceId: card.instanceId, occurrenceId: to.occurrenceId };
  const used = new Set<InstanceId>([card.instanceId]);
  for (const [index, material] of materials.entries()) {
    const path = ['materials', index];
    const reserved = checkReservedInstance(state, material.card.instanceId, [...path, 'card'],
      'reserved-summon-material', isEvaluatorAtLeast(evaluator, '7')
        ? { actor, card: material.card } : undefined);
    if (reserved) return reserved;
    if (used.has(material.card.instanceId)) {
      return failOperation('summon-material-invalid', material.card.instanceId, path);
    }
    if (!permitsMaterial(operation, material, state)) {
      const current = state.cards.find(entry => entry.instanceId === material.card.instanceId);
      if (!current || !matchesLocation(current.location, material.card.location)) {
        return failOperation('instance-not-in-origin', material.card.instanceId,
          [...path, 'card', 'location']);
      }
      return failOperation('summon-material-invalid', material.card.instanceId, path);
    }
    used.add(material.card.instanceId);
    // 手動の融合で墓地に残す素材は、所在だけを確かめて移動させない。
    if (isManualFusion && material.card.location.zone === 'graveyard'
      && matchesLocation(material.card.location, material.to)
      && state.cards.some(row => row.instanceId === material.card.instanceId
        && matchesLocation(row.location, material.to))) continue;
    const failure = relocateCard(state, material.card, material.to, 'material', catalog,
      { incomingHost: host, actor, evaluator });
    if (failure) {
      const diagnostic = failure.diagnostic;
      return { ...failure, diagnostic: { ...diagnostic, path: [...path, ...diagnostic.path] } };
    }
  }
}

function checkDescribedSummon(state: GameState, operation: Summon, catalog: Catalog,
  actor: Player, evaluator: string, sourceSelector: Selector, materialSelector: Selector) {
  const { card, materials } = operation;
  const [material] = materials;
  if (!material) return failOperation('summon-materials-missing', card.instanceId, ['materials']);
  const released = state.cards.find(row => row.instanceId === material.card.instanceId);
  return checkSelectedCard(state, sourceSelector, card.instanceId, catalog, actor, card,
    card, undefined, undefined, true, evaluator)
    ?? checkSelectedCard(state, materialSelector, material.card.instanceId, catalog, actor, card,
      material.card, undefined, undefined, true, evaluator)
    ?? (released && checkMoveRules(released, material.to, 'release', catalog, 'rule',
      undefined, state, evaluator));
}

/** 素材を先に処理し、空いた枠に召喚できたときだけ回数を使う。 */
export function applySummon(state: GameState, operation: Summon, catalog: Catalog,
  evaluator: string, link?: ChainLink, actor: Player = link?.actor ?? operation.to.controller,
  vacating?: InstanceId, phase?: ClauseOutcome['phase'], authority?: SummonAuthority) {
  const { card, method, to } = operation;
  if (authority?.describedMaterialSelector && authority.summonAction) {
    const issue = checkDescribedSummon(state, operation, catalog, actor, evaluator,
      authority.summonAction.selector, authority.describedMaterialSelector);
    if (issue) return issue;
  }
  const selection = selectLocatedInstance(state, card, ['self', 'opponent'], evaluator);
  if (selection) return selection;
  const restriction = checkRestrictions(state, catalog, actor, card, 'summon', evaluator,
    method, operation.treatedAs);
  if (restriction) return restriction;
  const checksEffectForm = phase === 'resolution' && isEvaluatorAtLeast(evaluator, '7');
  const invalid = checkSummon(state, operation, catalog, link, undefined, checksEffectForm);
  if (invalid) return invalid;
  const requirements = authority?.summonAction?.materials;
  if (requirements) {
    const issue = checkMaterialRequirements(state, catalog, actor, requirements, operation,
      link?.source, evaluator);
    if (issue) return issue;
  }
  const isManualFusion = phase === 'resolution' && link?.effect.kind === 'playerDescribed'
    && method === 'fusion';
  const usage = prepareSummonUsage(state, operation, catalog, actor, evaluator, isManualFusion,
    phase, authority);
  if (usage && !usage.ok) return usage;
  const failure = applySummonMaterials(state, operation, catalog, actor, evaluator, isManualFusion)
    ?? relocateCard(state, card, to, 'summon', catalog, { actor, evaluator, vacating });
  if (failure) return failure;
  if (authority?.summonAction?.banishOnDeparture && to.face === 'up') {
    const occurrence = { instanceId: card.instanceId, occurrenceId: to.occurrenceId };
    state.banishOnDeparture = [...state.banishOnDeparture ?? [], occurrence];
  }
  if (usage) state.usages = usage.usages;
  if (method === 'normal') {
    const player = state.players[to.controller];
    state.players[to.controller] = {
      ...player, normalSummonsRemaining: player.normalSummonsRemaining - 1,
    };
  }
}
