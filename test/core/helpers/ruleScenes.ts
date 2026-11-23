import {
  applyNode, decodeCatalog, type Catalog, type GameState,
} from '../../../src/core';
import { base, cost } from './bindingScene';
import { valueOf } from './branchRoute';
import { activation, clause, effect, pass, resolve, step } from './historyNodes';

export const negations = ['negateActivation', 'negateEffect'] as const;

export function withResponses(catalog: Catalog) {
  const replies = negations.map(kind => ({ ...base, effectKey: kind,
    timing: { phases: ['main1'], opportunity: 'response' },
    clauses: [{ ...cost, key: 'negate', phase: 'resolution', action: { kind } }] }));
  return valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card =>
    card.konamiId === effect.konamiId ? { ...card, effects: [...card.effects, ...replies] } : card) }));
}

export function negate(state: GameState, catalog: Catalog, kind: typeof negations[number]) {
  const first = state.chain!.links[0].link;
  const reply = activation(state, 'reply', first.source);
  const ref = { ...effect, effectKey: kind };
  const record = { ...reply, versions: { ...reply.versions, definitions: [ref] },
    lifecycle: { ...reply.lifecycle, link: { ...reply.lifecycle.link, effect: ref } } };
  const pending = valueOf(applyNode(state, record, catalog));
  return resolve(pass(pending), [clause('negate', 'resolution', { kind, linkId: first.id })], catalog).value;
}

export function endTurn(state: GameState, catalog: Catalog) {
  const ready = state.window ? pass(state) : state;
  return valueOf(applyNode(ready, step(ready, `node:end-${ready.turn}`,
    { kind: 'endTurn' }, { actor: ready.turnPlayer }), catalog));
}
