import type { ChainLink } from '../history/chain';
import type { Catalog, MoveReason } from '../catalog/definitions';
import type { InstanceId } from '../identifiers';
import { getKnownCardName, readCardProperties } from '../state/cardProperties';
import type { FieldOccurrence, FieldPlacement, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, isFieldOccurrenceAvailable, isValidPlacement, matchesLocation, matchesOccurrence,
  sharesSlot }
  from '../state/locations';
import { resolveOperationCard } from '../state/recordedSelection';
import { checkExtraPlacement } from './effectPlacement';
import { checkMoveRules } from './moveRules';
import { failOperation, failPlacement } from './operationMessages';
import type { RecordedOperation } from './operations';

type StateCard = GameState['cards'][number];
type Move = Extract<RecordedOperation, { kind: 'move' }>;
type DestinationOptions = Partial<Pick<Move, 'cause' | 'replacedBy' | 'placementEffect'>> & {
  isDeckTop?: boolean; incomingHost?: FieldOccurrence; link?: ChainLink; evaluator: string;
  vacating?: InstanceId;
};

/** 同じ個体が再登場した後の古い素材参照を除く。 */
export function hasMaterialHost(state: GameState, host: FieldOccurrence, evaluator = '6'): boolean {
  const resolved = resolveOperationCard(state, host.instanceId, evaluator);
  return resolved.ok && matchesMaterialHost(resolved.card, host);
}

function matchesMaterialHost(card: StateCard | undefined, host: FieldOccurrence) {
  const location = card?.location;
  return (location?.zone === 'monster' || location?.zone === 'extraMonster')
    && location.occurrenceId === host.occurrenceId;
}

/** 確定前の盤面で、枠の占有と登場の記録を照合する。 */
export function checkPlacement(state: GameState, card: StateCard, to: FieldPlacement,
  catalog: Catalog, _evaluator: string, vacating?: InstanceId) {
  if (!isValidPlacement(to)) return failPlacement(to);
  const occupant = state.cards.find(other => other.instanceId !== card.instanceId
    && other.instanceId !== vacating && isField(other.location) && sharesSlot(other.location, to));
  if (occupant) return failOperation('field-slot-occupied', occupant.instanceId);
  if (isField(card.location)) {
    if (card.location.occurrenceId === to.occurrenceId) return;
  } else if (isFieldOccurrenceAvailable(state, to.occurrenceId)) return;
  const { identity } = card;
  const name = identity.kind === 'known' && getKnownCardName(catalog, identity.konamiId);
  return failOperation('field-occurrence-invalid', to.occurrenceId, ['to'],
    name ? `「${name}」` : undefined);
}

/** 素材の重ね先は、その時点で場にいるエクシーズモンスターに限る。 */
export function checkMaterialHost(
  state: GameState, material: InstanceId, host: FieldOccurrence, catalog: Catalog,
  evaluator: string, incomingHost?: FieldOccurrence,
) {
  const resolved = resolveOperationCard(state, host.instanceId, evaluator, ['host']);
  if (!resolved.ok) return resolved;
  const card = resolved.card;
  const isIncoming = incomingHost && matchesOccurrence(incomingHost, host);
  if (!card || material === card.instanceId || !(isIncoming || matchesMaterialHost(card, host))) {
    return failOperation('material-host-invalid', host.instanceId);
  }
  const isXyz = readCardProperties(card.identity, catalog).hasType('xyz');
  if (isXyz === undefined) return failOperation('material-host-type-unknown', host.instanceId);
  if (!isXyz) return failOperation('material-host-type-invalid', host.instanceId);
  return { ok: true, host: { ...host, instanceId: card.instanceId } } as const;
}

/** 個体を移さず、行き先と移動理由を照合する。 */
export function checkRelocationDestination(state: GameState, card: StateCard, to: Location,
  reason: MoveReason | 'summon', catalog: Catalog, options: DestinationOptions) {
  if (matchesLocation(card.location, to)) {
    return failOperation('location-unchanged', card.instanceId);
  }
  if (to.zone === 'extraMonster' && reason !== 'summon'
    && !(isField(card.location) && sharesSlot(card.location, to))) {
    const { cause, evaluator, link, placementEffect } = options;
    const evidence = reason === 'place' && cause === 'effect' ? placementEffect : undefined;
    const failure = checkExtraPlacement(state, card, catalog, evaluator, evidence, link);
    if (failure) return failure;
  }
  if (isField(to)) {
    const failure = checkPlacement(state, card, to, catalog, options.evaluator, options.vacating);
    if (failure) return failure;
  } else if (to.zone === 'material') {
    const resolved = checkMaterialHost(
      state, card.instanceId, to.host, catalog, options.evaluator, options.incomingHost,
    );
    if (!resolved.ok) return resolved;
    to = { ...to, host: resolved.host };
  } else if (to.player !== card.owner || (!options.isDeckTop && card.owner === null)) {
    const isTransfer = options.cause === 'effect' && (
      (reason === 'addToHand' && to.zone === 'hand') || (reason === 'place' && to.zone === 'deck')
    );
    if (!isTransfer && !card.owner) return failOperation('card-owner-unknown', card.instanceId);
    if (!isTransfer) return failOperation('destination-owner-mismatch', card.instanceId);
  }
  if (reason !== 'summon') {
    const failure = checkMoveRules(card, to, reason, catalog, options.cause,
      options.replacedBy, state, options.evaluator);
    if (failure) return failure;
  }
  return { ok: true, to } as const;
}
