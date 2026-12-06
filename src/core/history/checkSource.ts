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
import { findEffectDefinition } from '../operations/effectPlacement';
import { getActivationSource, getRespondedLink } from './responseBinding';
import { CURRENT_EVALUATOR_VERSION } from './history';
import { responseMessages } from './responseMessages';

const materialGrant: Selector = { zones: ['material'], side: 'either', relation: 'itsMaterial' };

/** 応答の試算で未指定の付与元や発動許可が、結果を変え得るか調べる。 */
export function findUnboundSource(state: GameState, link: ChainLink, definition: EffectDefinition,
  catalog: Catalog): Diagnostic | undefined {
  if (definition.domain === 'granted') {
    const possible = state.cards.some(card => {
      if (card.identity.kind === 'known' && card.identity.konamiId !== definition.konamiId) {
        return false;
      }
      const issue = checkGrantSource(state, { ...link, grantSource: card }, catalog, definition);
      return !issue || issue.status === '情報不足';
    });
    if (possible) return failNode('grant-source-missing', link.committedAt,
      ['lifecycle', 'link', 'grantSource'], link.source.instanceId).diagnostic;
    return;
  }
  if (definition.domain !== 'spellTrap' || link.source.location.zone !== 'hand'
    || state.turnPlayer === link.actor) return;
  const spell = catalog.cards.find(card => card.konamiId === definition.konamiId);
  if (!spell?.isQuickPlaySpell) return;
  for (const { identity, location, instanceId } of state.cards) {
    if (!isField(location) || location.face !== 'up' || location.controller !== link.actor
      || identity.kind !== 'known') continue;
    const card = catalog.cards.find(row => row.konamiId === identity.konamiId);
    if (!card) continue;
    for (const effect of [...card.effects, ...(card.previousEffects ?? [])]) {
      if (!effect.permitsQuickPlayFromHand) continue;
      const source = { instanceId, occurrenceId: location.occurrenceId };
      const pinned = { ...link, handActivationPermission: { source, effect } };
      const failure = checkHandActivationPermission(state, pinned, catalog);
      if (failure?.status === '情報不足') return failure.diagnostic;
      if (!failure) return {
        code: 'hand-permission-unverified', reason: responseMessages['hand-permission-unverified'],
        nodeId: link.committedAt, path: ['lifecycle', 'link', 'handActivationPermission'],
        detail: instanceId };
    }
  }
}

/** 許可する効果の節と使用回数は、許可を受けた魔法とは別の登場に結び付ける。 */
export function bindPermissionSource(state: GameState, link?: ChainLink, committed?: LocatedCard) {
  const grant = link?.handActivationPermission;
  if (!link || !grant) return;
  const source = committed ?? state.cards.find(c => c.instanceId === grant.source.instanceId);
  if (source) return { ...link, effect: grant.effect,
    source: { instanceId: source.instanceId, location: source.location } };
}

/** 相手ターンの手札発動を許す永続効果の版・登場・適用先を照合する。 */
export function checkHandActivationPermission(state: GameState, link: ChainLink, catalog: Catalog,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const permission = link.handActivationPermission;
  const path = ['lifecycle', 'link', permission ? 'handActivationPermission' : 'source'];
  const invalid = () => failNode('effect-timing-invalid', link.committedAt, path);
  if (!permission) return invalid();
  const definition = findEffectDefinition(catalog, permission.effect);
  if (!definition) {
    return failNode('definition-missing', link.committedAt, [...path, 'effect'],
      permission.effect.effectKey);
  }
  const rule = definition.permitsQuickPlayFromHand;
  if (!rule || definition.timing.opportunity !== 'continuous'
    || !definition.timing.phases.includes(state.phase)) return invalid();
  const source = state.cards.find(card => card.instanceId === permission.source.instanceId);
  const location = source?.location;
  if (source?.identity.kind !== 'known' || source.identity.konamiId !== definition.konamiId
    || !location || !isField(location) || location.face !== 'up'
    || location.controller !== link.actor || !rule.sourceZones.includes(location.zone)
    || location.occurrenceId !== permission.source.occurrenceId) return invalid();
  if (state.negatedEffects.some(row => row.occurrence.occurrenceId === location.occurrenceId)) {
    return invalid();
  }
  const spell = state.cards.find(card => card.instanceId === link.source.instanceId);
  if (!spell) return invalid();
  const issue = checkSelector(state, rule.selector, spell, catalog, link.actor, source, undefined,
    undefined, undefined, evaluator);
  if (issue?.status === '情報不足') {
    return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: link.committedAt, path } };
  }
  if (issue) return invalid();
}

/** 付与元はコストを払う前に照合する。解決時には確定済みのリンクを使う。 */
export function checkGrantSource(state: GameState, link: ChainLink, catalog: Catalog,
  definition?: EffectDefinition, evaluator = CURRENT_EVALUATOR_VERSION) {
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
    triggerSource, undefined, evaluator);
  if (issue) return { ...issue, diagnostic: { ...issue.diagnostic, nodeId: link.committedAt,
    path: [...path, ...issue.diagnostic.path] } };
}

/** 発動元・付与元・誘発した個体を、参照した時点の盤面で照合する。 */
export function checkSource(state: GameState, source: LocatedCard, nodeId: NodeId,
  path: Diagnostic['path'], viewers: readonly Player[], actor?: Player, evaluator = '6') {
  const { instanceId, location } = source;
  const failure = location.zone === 'side' ? failOperation('side-deck-in-duel', instanceId)
    : selectLocatedInstance(state, source, viewers, evaluator);
  if (failure) return { ...failure, diagnostic: { ...failure.diagnostic, nodeId, path } };
  const card = state.cards.find(entry => entry.instanceId === instanceId);
  let controller = card?.owner;
  if (isField(location)) controller = location.controller;
  else if ('player' in location) controller = location.player;
  if (!card || !matchesLocation(card.location, location) || (actor && controller !== actor)) {
    return failNode('source-mismatch', nodeId, path, instanceId);
  }
}
