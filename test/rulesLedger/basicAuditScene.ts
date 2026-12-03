import { applyNode, createInitialState } from '../../src/core';
import type { RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, scene as makeScene } from '../moves/scene';

export function scene(...args: Parameters<typeof makeScene>): RouteSession {
  const route = makeScene(...args);
  return { ...route, deck: { ...route.deck, context: { format: 'OCG' } } };
}

export function prepareFieldFromRemainingMonsters(route: RouteSession): RouteSession {
  const { opening } = route;
  const { remaining } = opening;
  const state = createInitialState({ ...opening, remaining: { ...remaining, main: [] } });
  const monsters = remaining.main.map((card, slot) => ({ ...card,
    knownTo: ['self', 'opponent'] as const,
    location: { ...monster(slot), controller: 'self', face: 'up', position: 'attack',
      occurrenceId: `occurrence:prepared-${slot}` } as const,
  }));
  return { ...route, state: { ...state, cards: [...state.cards, ...monsters] } };
}

export function replayAction(before: RouteSession, after: RouteSession, intent: 'commit' | 'replay' = 'commit') {
  return after.nodes.slice(before.nodes.length).reduce((state, { executable }) =>
    valueOf(applyNode(state, executable, before.catalog, intent)), before.state);
}
