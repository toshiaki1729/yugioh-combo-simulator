import type { ChainLink } from '../history/chain';
import type { Catalog, MoveReason } from '../catalog/definitions';
import type { InstanceId, OccurrenceId, Player } from '../identifiers';
import type { DeckKnowledge, RecordedOperation } from './operations';
import type { FieldOccurrence, LocatedCard, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, matchesLocation, recordNegationCheck } from '../state/locations';
import { projectOrders, updateLayoutDeck } from '../state/identityLayouts';
import { retireReturnedResults } from '../state/recordedCards';
import { observeInstances, selectLocatedInstance } from './deckObservations';
import { findPendingDisposal } from './negatedCardActivation';
import { checkRestrictions } from './restrictions';
import { failOperation } from './operationMessages';
import { isEvaluatorAtLeast } from '../history/history';
import { checkRelocationDestination } from './relocationDestination';

export { checkMaterialHost, hasMaterialHost } from './relocationDestination';

type StateCard = GameState['cards'][number];
type Move = Extract<RecordedOperation, { kind: 'move' }>;
type MoveOptions = Partial<Pick<Move, 'cause' | 'replacedBy' | 'placementEffect'>> & {
  vacating?: InstanceId; isDeckTop?: boolean;
  grantsSetTurnActivation?: boolean; confirmedViewer?: Player;
};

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

function resetNegation(state: GameState, occurrenceId: OccurrenceId, isStillOnField: boolean) {
  const matches = state.negatedEffects.filter(entry =>
    entry.occurrence.occurrenceId === occurrenceId);
  if (!matches.length) return;
  const pending = isStillOnField ? undefined
    : matches.find(entry => entry.negatesPendingAfterDeparture !== false);
  const { startsAt } = pending ?? matches[0];
  recordNegationCheck(state, occurrenceId, startsAt);
  if (pending) {
    const reference = startsAt ? { occurrenceId, startsAt } : occurrenceId;
    state.departedNegatedOccurrences = [...state.departedNegatedOccurrences ?? [], reference];
  }
  state.negatedEffects = state.negatedEffects.filter(entry =>
    entry.occurrence.occurrenceId !== occurrenceId
    || (isStillOnField && entry.duration !== 'whileFaceUp' && !entry.resetsWhenFaceDown));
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
  if (isField(card.location) && state.banishOnDeparture?.length
    && !((to.zone === 'monster' || to.zone === 'extraMonster') && to.face === 'up')) {
    const occurrence = card.location.occurrenceId;
    state.banishOnDeparture = state.banishOnDeparture.filter(row =>
      row.occurrenceId !== occurrence);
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
    resetNegation(state, occurrence, isField(to));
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
  const blocked = checkRestrictions(state, catalog, options.actor, card, 'move', options.evaluator,
    undefined, undefined, to);
  if (blocked) return blocked;
  const destination = checkRelocationDestination(state, card, to, reason, catalog, options);
  if (!destination.ok) return destination;
  return commitLocation(state, card, destination.to, options);
}

function checkAndBindMoveSource(state: GameState, source: LocatedCard, to: Location,
  reason: MoveReason | 'summon', catalog: Catalog,
  options: MoveOptions & { actor: Player; evaluator: string }) {
  if (isEvaluatorAtLeast(options.evaluator, '7') && options.cause === 'cost'
    && state.cards.some(card => card.instanceId === source.instanceId
      && matchesLocation(card.location, source.location))) {
    const failure = checkRestrictions(state, catalog, options.actor, source, 'move',
      options.evaluator, undefined, undefined, to);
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
