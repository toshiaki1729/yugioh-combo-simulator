import type { Catalog, MoveCause, MoveReason } from '../catalog/definitions';
import type { GameState } from '../state/gameState';
import type { CardInstance, LocatedCard, Location } from '../state/cards';
import { extraDeckTypes, readCardProperties } from '../state/cardProperties';
import { isField } from '../state/locations';
import { findPendingDisposal } from './negatedCardActivation';
import { getDepartureBanishment } from './attachedMaterials';
import { findEffectDefinition } from './effectPlacement';
import { failOperation } from './operationMessages';
import { getLocatedOperands, type RecordedOperation } from './operations';
import type { ChainLink } from '../history/chain';
import type { Player } from '../identifiers';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from '../history/history';
import { listCopyAlternatives } from '../state/copyAlternatives';
import { checkRecordedReferences } from '../state/recordedSelection';

const handChoiceRuleVersion = 4;

type Replacement = Extract<RecordedOperation, { kind: 'move' }>['replacedBy'];

function permitsMove(reason: MoveReason, from: Location, to: Location, cause?: MoveCause): boolean {
  const isGraveDestination = to.zone === 'graveyard' || to.zone === 'extra';
  switch (reason) {
    case 'discard': return from.zone === 'hand' && to.zone === 'graveyard';
    case 'release': return (isField(from) || from.zone === 'hand') && isGraveDestination;
    case 'destroy': return (isField(from) || ['hand', 'deck', 'extra'].includes(from.zone))
      && isGraveDestination;
    case 'send': return to.zone === 'graveyard' || (to.zone === 'extra' && to.face === 'up');
    case 'material':
      return ['graveyard', 'extra', 'material', 'deck', 'banished'].includes(to.zone);
    case 'addToHand': return to.zone === 'hand';
    case 'banish': return to.zone === 'banished' && from.zone !== 'banished';
    case 'place':
      if (to.zone === 'extra') return cause === 'effect' && to.face === 'up';
      if (to.zone === 'monster' || to.zone === 'extraMonster') {
        return from.zone === 'monster' || from.zone === 'extraMonster';
      }
      return to.zone === 'spellTrap' || to.zone === 'fieldSpell' || to.zone === 'deck';
    case 'return': return ['hand', 'deck', 'extra'].includes(to.zone)
      || (from.zone === 'banished' && (isField(to) || to.zone === 'graveyard'));
  }
}

/** 操作が参照する結果の所在と、使用しないと決めた個体の保護を確かめる。 */
export function checkReservedCost(state: GameState, operation: RecordedOperation,
  link?: ChainLink, evaluator = CURRENT_EVALUATOR_VERSION,
  actor = link?.actor ?? state.turnPlayer) {
  const usesActorView = isEvaluatorAtLeast(evaluator, '7');
  if (usesActorView && operation.kind !== 'reveal') {
    const refs = getLocatedOperands(operation).map(card => card.instanceId);
    if ('host' in operation) refs.push(operation.host.instanceId);
    if (operation.kind === 'negateInstance') refs.push(operation.occurrence.instanceId);
    const unresolved = checkRecordedReferences(state, refs);
    if (unresolved) return unresolved;
  }
  if (operation.kind === 'summon') {
    for (const [index, { card }] of operation.materials.entries()) {
      const issue = checkReservedInstance(state, card.instanceId, ['materials', index, 'card'],
        'reserved-summon-material', usesActorView ? { actor, card } : undefined);
      if (issue) return issue;
    }
  }
  if (operation.kind === 'move' && operation.cause === 'cost'
    && (operation.card.location.zone === 'hand' || usesActorView)) {
    return checkReservedInstance(state, operation.card.instanceId, ['card'], 'reserved-hand-cost',
      usesActorView ? { actor, card: operation.card } : undefined);
  }
  if (usesActorView && (operation.kind === 'attach' || (operation.kind === 'move'
    && (operation.reason === 'material' || operation.cause === 'summonMaterial')))
    && operation.card.location.zone !== 'hand') {
    return checkReservedInstance(state, operation.card.instanceId, ['card'],
      'reserved-summon-material', { actor, card: operation.card });
  }
  if (operation.kind === 'summon' || operation.kind === 'attach'
    || (operation.kind === 'move' && (operation.reason === 'place'
      || (operation.cause === 'rule' && operation.reason === 'discard')
      || operation.reason === 'material' || operation.cause === 'summonMaterial'))) {
    const effectLink = operation.kind === 'move' && operation.cause === 'effect' ? link : undefined;
    return checkReservedHandChoice(state, operation.card, evaluator, ['card'], effectLink, actor);
  }
}

/** 初手で使わないと決めた手札でも、相手の効果で動くことはある。 */
export function checkReservedHandChoice(state: GameState, card: LocatedCard,
  evaluator = CURRENT_EVALUATOR_VERSION, path: readonly (string | number)[],
  effectLink?: ChainLink, actor = effectLink?.actor ?? state.turnPlayer) {
  if (Number(evaluator) >= handChoiceRuleVersion && card.location.zone === 'hand') {
    if (effectLink) {
      const owner = state.cards.find(entry => entry.instanceId === card.instanceId)?.owner;
      if (owner && owner !== effectLink.actor) return;
    }
    return checkReservedInstance(state, card.instanceId, path, 'reserved-hand-choice',
      isEvaluatorAtLeast(evaluator, '7') ? { actor, card } : undefined);
  }
}

/** コストや召喚素材の移動前に、元の個体が初手で予約されていないか調べる。 */
export function checkOpeningReservations(state: GameState,
  operations: readonly RecordedOperation[], link?: ChainLink, evaluator?: string, actor?: Player) {
  for (const [index, operation] of operations.entries()) {
    const issue = checkReservedCost(state, operation, link, evaluator, actor);
    if (issue) return { ...issue, diagnostic: { ...issue.diagnostic,
      path: [index, ...issue.diagnostic.path] } };
  }
}

/** 選ぶ側が予約済みの個体と区別できない札は使用できない。 */
export function checkReservedInstance(state: GameState, id: LocatedCard['instanceId'],
  path: readonly (string | number)[],
  code: 'reserved-hand-cost' | 'reserved-summon-material' | 'reserved-hand-choice',
  selection?: { actor: Player; card: LocatedCard }) {
  if (!state.reserved.length) return;
  if (selection) {
    const alternatives = listCopyAlternatives(state, selection.actor, selection.card,
      new Set(state.reserved));
    if (alternatives.some(({ aliases }) => state.reserved.some(id => aliases.has(id)))) {
      return failOperation(code, id, path);
    }
    return;
  }
  const candidates = state.cards.find(card => card.instanceId === id)?.possibleInstances?.actual;
  if (state.reserved.includes(id) || (candidates?.length
    && candidates.every(candidate => state.reserved.includes(candidate)))) {
    return failOperation(code, id, path);
  }
}

function checkDiscardReplacement(card: LocatedCard, to: Location, reason: MoveReason,
  catalog: Catalog, replacedBy: NonNullable<Replacement>) {
  if (reason !== 'discard' || card.location.zone !== 'hand' || to.zone !== 'banished') {
    return failOperation('move-action-invalid', card.instanceId);
  }
  const id = replacedBy.evidenceId;
  if (!id.trim() || !catalog.evidence.some(entry => entry.id === id)) {
    return failOperation('replacement-evidence-missing', card.instanceId,
      ['replacedBy', 'evidenceId']);
  }
  const definitions = replacedBy.effect ? [findEffectDefinition(catalog, replacedBy.effect)]
    : catalog.cards.flatMap(entry => entry.effects);
  const replacements = definitions.filter(effect => effect?.timing.opportunity === 'continuous')
    .map(effect => effect?.discardReplacement).filter(entry => entry?.evidenceId === id);
  if (replacements.length > 1) {
    return failOperation('replacement-evidence-missing', card.instanceId, ['replacedBy']);
  }
  if (replacements[0]?.to !== to.zone
    || replacements[0].face !== to.face) {
    return failOperation('replacement-mismatch', card.instanceId, ['replacedBy']);
  }
}

function checkReturnDestination(card: LocatedCard, to: Location,
  traits: ReturnType<typeof readCardProperties>) {
  // 手札とメインデッキにある個体は、元々エクストラデッキのモンスターではない。
  const isMainOrigin = card.location.zone === 'hand' || card.location.zone === 'deck';
  const isExtra = isMainOrigin ? false : traits.hasType(...extraDeckTypes);
  if (isExtra === undefined) return failOperation('extra-deck-type-unknown', card.instanceId);
  if (isExtra !== (to.zone === 'extra') || (to.zone === 'extra' && to.face !== 'down')) {
    return failOperation('return-destination-invalid', card.instanceId);
  }
}

/** 移動の理由と具体的な移動先を照合し、行き先を変える共通ルールも確認する。 */
export function checkMoveRules(
  card: LocatedCard & Pick<CardInstance, 'identity'>, to: Location, reason: MoveReason,
  catalog: Catalog,
  cause?: MoveCause, replacedBy?: Replacement, state?: GameState,
  evaluator = CURRENT_EVALUATOR_VERSION,
) {
  const from = card.location;
  if (replacedBy) return checkDiscardReplacement(card, to, reason, catalog, replacedBy);
  if (reason !== 'banish' && getDepartureBanishment(state, card, to.zone)) {
    const canPay = cause !== 'cost' || reason === 'release' || reason === 'material';
    if (!canPay) return failOperation('restriction-violated', card.instanceId);
    if (reason !== 'discard' && to.zone === 'banished' && to.face === 'up') return;
    return failOperation('move-action-invalid', card.instanceId);
  }
  if (!permitsMove(reason, from, to, cause)) {
    return failOperation('move-action-invalid', card.instanceId);
  }
  const traits = readCardProperties(card.identity, catalog);
  const isScale = to.zone === 'spellTrap' && to.position === 'pendulum';
  if (isScale || (reason === 'place' && to.zone === 'extra')) {
    const isPendulum = traits.hasType('pendulum');
    if (isPendulum === undefined) return failOperation('pendulum-type-unknown', card.instanceId);
    if (!isPendulum) {
      const code = isScale ? 'pendulum-scale-type-invalid' : 'extra-deck-destination-invalid';
      return failOperation(code, card.instanceId);
    }
    return;
  }
  if (to.zone === 'hand' || to.zone === 'deck' || (to.zone === 'extra' && reason === 'return')) {
    return checkReturnDestination(card, to, traits);
  }
  if (to.zone !== 'extra' && !(to.zone === 'graveyard' && isField(from))) return;
  if (to.zone === 'extra' && reason === 'material' && to.face === 'down') {
    const isExtra = traits.hasType(...extraDeckTypes);
    if (isExtra === true) return;
    if (isExtra === undefined) return failOperation('extra-deck-type-unknown', card.instanceId);
  }
  if (!isField(from)) return failOperation('extra-deck-destination-invalid', card.instanceId);
  if (state && findPendingDisposal(state, card, evaluator)) {
    if (to.zone === 'extra') {
      return failOperation('extra-deck-destination-invalid', card.instanceId);
    }
    if ((reason === 'send' && cause === 'rule') || (reason === 'destroy' && cause === 'effect')) {
      return;
    }
    return failOperation('negated-card-disposal', card.instanceId);
  }
  const isPendulum = traits.hasType('pendulum');
  if (isPendulum === undefined) return failOperation('pendulum-type-unknown', card.instanceId);
  if (isPendulum && !(to.zone === 'extra' && to.face === 'up')) {
    return failOperation('pendulum-must-enter-extra', card.instanceId);
  }
  if (!isPendulum && to.zone === 'extra') {
    return failOperation('extra-deck-destination-invalid', card.instanceId);
  }
}
