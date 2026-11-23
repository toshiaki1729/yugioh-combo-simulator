import { decodeCatalog } from '../../../src/core';
import { valueOf } from './branchRoute';
import { activation, effect } from './historyNodes';
import { context, openBoard } from './reducerBoards';

export const payment = { kind: 'payLifePoints', player: 'self', amount: 100 } as const;
export const cost = { key: 'pay', phase: 'activation', isMandatory: true, choices: [],
  evidenceId: 'example', capability: 'supported', action: { kind: 'payLifePoints', amount: 100 } };
export const selector = { side: 'actor', zones: ['hand'] };
export const recruit = { ...cost, key: 'recruit', phase: 'resolution', action: { kind: 'summon', selector, method: 'special' } };
export const base = { ...effect, conditions: [], timing: { phases: ['main1'], opportunity: 'open' },
  evidenceIds: [], usage: [], clauses: [cost] };

export function data(clauses: readonly unknown[], fields = {}) {
  return { ...context.catalog, cards: context.catalog.cards.map(card => card.konamiId === effect.konamiId
    ? { ...card, effects: [{ ...base, clauses, ...fields }] } : card) };
}

export function scene(clauses: readonly unknown[], fields = {}) {
  const catalog = valueOf(decodeCatalog(data(clauses, fields)));
  const state = openBoard();
  const node = activation(state, 'effect', state.cards[0]);
  return { catalog, state, node };
}
