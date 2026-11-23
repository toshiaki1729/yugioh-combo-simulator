import type { NodeId, Player } from '../identifiers';
import type { EffectDefinition, Catalog, Selector } from '../catalog/definitions';
import { checkSelector } from '../judgment/checkSelector';
import type { ChainLink } from './chain';
import type { Diagnostic } from '../judgment/judgment';
import { selectLocatedInstance } from '../operations/deckObservations';
import { failOperation } from '../operations/operationMessages';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, matchesLocation } from '../state/locations';
import { failNode } from './historyMessages';
import { getActivationSource, getRespondedLink } from './responseBinding';

const materialGrant: Selector = { zones: ['material'], side: 'either', relation: 'itsMaterial' };

/** 付与元はコストを払う前に照合する。解決時には確定済みのリンクを使う。 */
export function checkGrantSource(state: GameState, link: ChainLink, catalog: Catalog,
  definition?: EffectDefinition) {
  const path = ['lifecycle', 'link', 'grantSource'];
  const grant = link.grantSource;
  const card = state.cards.find(entry => entry.instanceId === grant?.instanceId);
  if (!card) {
    return failNode('grant-source-missing', link.committedAt, path, link.source.instanceId);
  }
  if (!definition) return;
  const selector = definition.grantSource ?? materialGrant;
  const triggerSource = getActivationSource(state, getRespondedLink(state, link)) ?? null;
  const issue = checkSelector(state, selector, card, catalog, link.actor, link.source, undefined,
    triggerSource);
  if (issue) return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: link.committedAt,
    path: [...path, ...issue.diagnostic.path] } };
}

/** 発動元・付与元・誘発した個体を、参照した時点の盤面で照合する。 */
export function checkSource(state: GameState, source: LocatedCard, nodeId: NodeId,
  path: Diagnostic['path'], viewers: readonly Player[], actor?: Player) {
  const { instanceId, location } = source;
  const failure = location.zone === 'side' ? failOperation('side-deck-in-duel', instanceId)
    : selectLocatedInstance(state, source, viewers);
  if (failure) return { ...failure, diagnostic: { ...failure.diagnostic, nodeId, path } };
  const card = state.cards.find(entry => entry.instanceId === instanceId);
  let controller = card?.owner;
  if (isField(location)) controller = location.controller;
  else if ('player' in location) controller = location.player;
  if (!card || !matchesLocation(card.location, location) || (actor && controller !== actor)) {
    return failNode('source-mismatch', nodeId, path, instanceId);
  }
}
