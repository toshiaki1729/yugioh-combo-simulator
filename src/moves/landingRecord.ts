import { matchesRecord, queryResponseEligibility, type Catalog, type ExecutableNode,
  type GameState, type Landing, type LandingCard, type Opening } from '../core';
import { evaluateGoals } from './evaluateGoals';
import { hasResponseTiming, pinEffect } from './effectCandidates';
import { getGoalZone, projectGoalKnowledge } from './goalKnowledge';
import { readGoalRevision, type RouteGoals } from './routeGoals';
import { goalMessages } from './goalMessages';

/** 使用した側を省略せず、当時の盤面と差分を同じ形式で表示する。 */
export function labelLandingUsage(usage: Landing['usages'][number]) {
  const player = usage.subject.player;
  return { ...usage, player, playerLabel: goalMessages.players[player] };
}

/** 自分に残った手札・場・墓地などのカード。効果を使えるという判定は含めない。 */
export function listLandingResources(landing: Landing) {
  const materials = new Set(landing.cards.filter(card => getGoalZone(card.location) === 'monster')
    .map(card => card.instanceId));
  return landing.cards.filter(({ location, use }) => {
    if (location.zone === 'material') return materials.has(location.host.instanceId);
    return use !== 'reserved' && getGoalZone(location) !== undefined
      && !(location.zone === 'banished' && location.player === null);
  });
}

function recordRemainingEffects(cards: readonly LandingCard[], state: GameState, catalog: Catalog,
  path: readonly ExecutableNode[]) {
  const activations = path.flatMap(({ actor, lifecycle }) =>
    actor === 'self' && lifecycle.kind === 'activate' ? [lifecycle.link] : []);
  const usedProcedures = path.filter(row => row.actor === 'self'
    && row.lifecycle.kind === 'procedure');
  return cards.flatMap(card => {
    const identity = card.identity;
    if (identity.kind !== 'known') return [];
    const definition = catalog.cards.find(row => row.konamiId === identity.konamiId);
    return (definition?.effects ?? []).flatMap(effect => {
      const pin = pinEffect(effect);
      if (effect.timing.opportunity === 'continuous') return [];
      const used = activations.some(link => (link.grantSource ?? link.source).instanceId
        === card.instanceId && matchesRecord(link.effect, pin)) || usedProcedures.some(node =>
        node.versions.definitions.some(ref => matchesRecord(ref, pin)) && node.clauses.some(row =>
          row.operations.some(op => op.kind === 'summon'
            && op.card.instanceId === card.instanceId)));
      if (used) return [];
      const source = { instanceId: card.instanceId, location: card.location };
      const canRespond = state.window && card.use !== 'reserved' && hasResponseTiming(effect)
        && queryResponseEligibility(state, state.window, pin, catalog, { player: 'self', source })
          .kind === 'can';
      return [{ source, effect: pin, cardName: card.displayName,
        status: canRespond ? 'proven-at-window' as const : 'unused-in-record' as const }];
    });
  });
}

/** 再生可能な時点でだけ採取し、過去の着地点を現在のカタログで補完しない。 */
export function recordLandingFacts(goals: RouteGoals, landing: Landing, state: GameState,
  opening: Opening, catalog: Catalog, path: readonly ExecutableNode[]) {
  const needsKnowledge = landing.cards.some(card => getGoalZone(card.location) !== undefined
    && (card.identity.kind !== 'known'
      || (card.location.zone === 'banished' && card.location.player === null)));
  const knowledge = needsKnowledge
    ? projectGoalKnowledge(state, opening, catalog, landing.viewer ?? 'self',
      path.at(-1)?.versions.evaluator) : undefined;
  const definition = readGoalRevision(goals);
  const effects = recordRemainingEffects(listLandingResources(landing), state, catalog, path);
  return { ...(knowledge && { knowledge }), effects,
    ...(definition && { evaluation: evaluateGoals(definition, { ...landing, knowledge }) }) };
}

/** 着地点の盤面と同じ枝の版に固定する追加記録。 */
export type LandingFacts = ReturnType<typeof recordLandingFacts>;
