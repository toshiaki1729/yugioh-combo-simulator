import type { ChainLink } from '../history/chain';
import type { Catalog, MoveReason } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import type { DeckKnowledge, RecordedOperation } from './operations';
import type { FieldOccurrence, FieldPlacement, LocatedCard, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, isValidPlacement, matchesLocation, matchesOccurrence, sharesSlot }
  from '../state/locations';
import { projectOrders, updateLayoutDeck } from '../state/identityLayouts';
import { retireReturnedResults } from '../state/recordedCards';
import { resolveOperationCard } from '../state/recordedSelection';
import { getKnownCardName, readCardProperties } from '../state/cardProperties';
import { observeInstances, selectLocatedInstance } from './deckObservations';
import { checkExtraPlacement } from './effectPlacement';
import { checkMoveRules } from './moveRules';
import { findPendingDisposal } from './negatedCardActivation';
import { checkRestrictions } from './restrictions';
import { failOperation, failPlacement } from './operationMessages';
import { isEvaluatorAtLeast } from '../history/history';

type StateCard = GameState['cards'][number];
type Move = Extract<RecordedOperation, { kind: 'move' }>;
type MoveOptions = Partial<Pick<Move, 'cause' | 'replacedBy' | 'placementEffect'>> & {
  isDeckTop?: boolean; grantsSetTurnActivation?: boolean; confirmedViewer?: Player;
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

function checkPlacement(state: GameState, card: StateCard, to: FieldPlacement,
  catalog: Catalog, _evaluator: string) {
  if (!isValidPlacement(to)) return failPlacement(to);
  const occupant = state.cards.find(other => other.instanceId !== card.instanceId
    && isField(other.location) && sharesSlot(other.location, to));
  if (occupant) return failOperation('field-slot-occupied', occupant.instanceId);
  if (isField(card.location)) {
    if (card.location.occurrenceId === to.occurrenceId) return;
  } else {
    const isActive = state.cards.some(other => isField(other.location)
      && other.location.occurrenceId === to.occurrenceId);
    if (!isActive && !state.retiredOccurrences?.includes(to.occurrenceId)) return;
  }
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

function updateDeck(state: GameState, player: Player, instanceId: InstanceId, enters: boolean,
  evaluator: string) {
  const owner = state.players[player];
  function update(knowledge: DeckKnowledge): DeckKnowledge {
    if (enters) return { ...knowledge, unordered: [...knowledge.unordered, instanceId] };
    return {
      knownTop: knowledge.knownTop.filter(id => id !== instanceId),
      knownBottom: knowledge.knownBottom.filter(id => id !== instanceId),
      unordered: knowledge.unordered.filter(id => id !== instanceId),
    };
  }
  if (!isEvaluatorAtLeast(evaluator, '7')) {
    updateLayoutDeck(state, player, state.cards.findIndex(card => card.instanceId === instanceId),
      enters);
  }
  const count = owner.remainingDeckCount;
  state.players[player] = {
    ...owner,
    ...(owner.recordedDeckOrder && { recordedDeckOrder: update(owner.recordedDeckOrder) }),
    remainingDeckCount: count === null ? null : count + (enters ? 1 : -1),
    deckKnowledgeByViewer: {
      self: update(owner.deckKnowledgeByViewer.self),
      opponent: update(owner.deckKnowledgeByViewer.opponent),
    },
  };
}

function getViewers(card: StateCard, to: Location, confirmedViewer?: Player): readonly Player[] {
  if (to.zone === 'graveyard' || to.zone === 'material' || ('face' in to && to.face === 'up')) {
    return ['self', 'opponent'];
  }
  if (to.zone === 'deck') return [];
  const viewer = isField(to) ? to.controller : to.player;
  if (!viewer) return [];
  if (card.location.zone === 'deck') {
    return confirmedViewer && confirmedViewer !== viewer ? [viewer, confirmedViewer] : [viewer];
  }
  return card.knownTo.includes(viewer) ? card.knownTo : [...card.knownTo, viewer];
}

function commitLocation(state: GameState, card: StateCard, to: Location,
  options: MoveOptions & { evaluator: string }) {
  if (isField(to) && to.face === 'down') {
    const pending = findPendingDisposal(state, card, options.evaluator);
    if (pending && state.chain) {
      const { disposalNode, cleanupSource, ...reset } = pending;
      state.chain = { ...state.chain, links: state.chain.links.map(row =>
        row === pending ? reset : row) };
    }
  }
  if (isField(card.location) && (!isField(to) || to.face === 'down')) {
    const occurrence = card.location.occurrenceId;
    state.restrictions = state.restrictions.filter(({ source, definition }) => {
      if (!isField(source.location) || source.location.occurrenceId !== occurrence) return true;
      if (definition.duration === 'whileFaceUp') {
        return isField(to) && definition.starts === 'fieldEntry';
      }
      return definition.duration !== 'whileOnField' || isField(to);
    });
    const shouldCarryOver = state.negatedEffects.some(entry =>
      entry.occurrence.occurrenceId === occurrence && entry.negatesPendingAfterDeparture !== false);
    if (!isField(to) && shouldCarryOver) {
      state.departedNegatedOccurrences = [...state.departedNegatedOccurrences ?? [], occurrence];
    }
    state.negatedEffects = state.negatedEffects.filter(entry =>
      entry.occurrence.occurrenceId !== occurrence
      || (isField(to) && entry.duration !== 'whileFaceUp' && !entry.resetsWhenFaceDown));
  }
  if (isField(card.location) && !isField(to)) {
    state.retiredOccurrences = [...state.retiredOccurrences ?? [], card.location.occurrenceId];
  }
  if (card.location.zone === 'deck') {
    updateDeck(state, card.location.player, card.instanceId, false, options.evaluator);
  }
  if (to.zone === 'deck') updateDeck(state, to.player, card.instanceId, true, options.evaluator);
  const viewers = getViewers(card, to, options.confirmedViewer);
  const keepsReveal = isEvaluatorAtLeast(options.evaluator, '7') && !options.isDeckTop
    && card.location.zone === 'deck' && to.zone !== 'deck' && card.identity.kind === 'known';
  const knownTo = keepsReveal ? [...new Set([...viewers, ...card.knownTo])] : viewers;
  const { setTurn, canActivateOnSetTurn, ...instance } = card;
  const isSet = (to.zone === 'spellTrap' || to.zone === 'fieldSpell') && to.face === 'down';
  const from = card.location;
  const wasSet = (from.zone === 'spellTrap' || from.zone === 'fieldSpell') && from.face === 'down';
  const turn = isSet && !wasSet ? state.turn : setTurn;
  const permitted = isSet && (wasSet ? canActivateOnSetTurn : options.grantsSetTurnActivation);
  const moved = { ...instance, location: to, knownTo,
    ...(isField(to) && turn !== undefined && { setTurn: turn }),
    ...(permitted && { canActivateOnSetTurn: true }) };
  state.cards = state.cards.map(entry => entry === card ? moved : entry);
  if (isEvaluatorAtLeast(options.evaluator, '7')) {
    if (to.zone === 'deck') retireReturnedResults(state, moved, to.player);
    return;
  }
  if (card.location.zone === 'deck') projectOrders(state, card.location.player);
  if (to.zone === 'deck') projectOrders(state, to.player);
  if (!options.isDeckTop && knownTo.length && card.possibleInstances) {
    if (!observeInstances(state, moved, card.possibleInstances.actual, knownTo)) {
      return failOperation('observation-invalid', card.instanceId);
    }
  }
}

/** 操作専用の盤面で個体を移し、デッキの枚数と場を離れた記録も一緒に更新する。 */
export function relocateCard(
  state: GameState, source: LocatedCard, to: Location, reason: MoveReason | 'summon',
  catalog: Catalog,
  options: MoveOptions & { incomingHost?: FieldOccurrence;
    link?: ChainLink; actor: Player; evaluator: string },
) {
  const selection = checkAndBindMoveSource(state, source, to, reason, catalog, options);
  if (selection) return selection;
  const card = state.cards.find(entry => entry.instanceId === source.instanceId);
  if (!card || !matchesLocation(card.location, source.location)) {
    return failOperation('instance-not-in-origin', source.instanceId, ['card', 'location']);
  }
  if (card.location.zone === 'side' || to.zone === 'side') {
    return failOperation('side-deck-in-duel', card.instanceId);
  }
  const blocked = checkRestrictions(state, catalog, options.actor, card, 'move', options.evaluator);
  if (blocked) return blocked;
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
    const failure = checkPlacement(state, card, to, catalog, options.evaluator);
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
  return commitLocation(state, card, to, options);
}

function checkAndBindMoveSource(state: GameState, source: LocatedCard, to: Location,
  reason: MoveReason | 'summon', catalog: Catalog,
  options: MoveOptions & { actor: Player; evaluator: string }) {
  if (isEvaluatorAtLeast(options.evaluator, '7') && options.cause === 'cost'
    && state.cards.some(card => card.instanceId === source.instanceId
      && matchesLocation(card.location, source.location))) {
    const failure = checkRestrictions(state, catalog, options.actor, source, 'move',
      options.evaluator);
    if (failure) return failure;
  }
  if (reason === 'summon' || options.isDeckTop) return;
  const isHidden = to.zone === 'hand' || to.zone === 'deck' || ('face' in to && to.face === 'down');
  const holder = isField(to) ? to.controller : 'player' in to && to.player;
  const viewers: Player[] = isHidden ? [] : ['self', 'opponent'];
  if (isHidden && holder) viewers.push(holder);
  if (options.confirmedViewer && !viewers.includes(options.confirmedViewer)) {
    viewers.push(options.confirmedViewer);
  }
  return selectLocatedInstance(state, source, viewers, options.evaluator);
}
