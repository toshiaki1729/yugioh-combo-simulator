import { applyNode, startOpening, type CardAttributes, type DeckVersion, type EffectClause, type ExecutableNode,
  type InstanceId, type Selector } from '../../src/core';
import { commitMoveDraft, startRouteSession, type DraftQuestion, type RouteSession }
  from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { inspectAction } from '../moves/chainScene';
import { clause, deck, definition, select, selectorChoice, withEffects } from '../moves/draftScene';
import { activation, directActivation, fieldMonster, prepareCard } from './activationAuditScene';
import { scene } from './basicAuditScene';

export const opposingMonsters = { side: 'other', zones: ['monster', 'extraMonster'] } as const;
export const namedDeckCard = { ...deck, konamiIds: [90006] };
export const destroy = (key: string, selector: Selector) =>
  clause(key, { kind: 'move', selector, to: 'graveyard', reason: 'destroy', cause: 'effect' },
    { phase: 'resolution' });
export const findInDeck = (selector: Selector) => clause('search', {
  kind: 'move', selector, to: 'hand', reason: 'addToHand', cause: 'effect',
}, { phase: 'resolution', choices: [selectorChoice('found', selector)] });
export const drawOne = clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' });

export function namedSearchScene(remaining: number[], certainty?: 'exact' | 'minimum',
  otherAttributes?: CardAttributes, includeExtra = false) {
  const hand = [90001, 90006, 90002, 90003, 90004];
  const base = scene(hand, remaining);
  const others = otherAttributes
    ? [{ attributes: otherAttributes, certainty: 'exact' as const, copies: 1 }] : [];
  const extra = includeExtra
    ? base.deck.entries.extra.map(entry => ({ ...entry, certainty: 'exact' as const })) : [];
  const partial: DeckVersion = { ...base.deck, registration: 'partial',
    mainTotal: base.deck.mainTotal + 1, entries: { extra, side: [],
      main: [...base.deck.entries.main.map(entry => ({ ...entry,
        certainty: 'konamiId' in entry && entry.konamiId === 90006
          ? certainty ?? 'minimum' : 'exact' as const })),
      ...others] } };
  const registered = certainty ? partial : base.deck;
  const instance = base.opening.hand[0].card.instanceId;
  const opening = valueOf(startOpening(registered, { method: 'specified', id: base.opening.id,
    hand: hand.map(konamiId => ({ card: { kind: 'card', konamiId }, use: 'available' })) })).opening;
  const route = valueOf(startRouteSession(registered, opening, base.catalog, base.getCard));
  return { source: instance, ready: prepareCard(route, instance, fieldMonster(0)) };
}

export function runActivation(route: RouteSession, source: InstanceId,
  effect: Parameters<typeof directActivation>[2],
  answer?: (question: DraftQuestion) => ReturnType<typeof select> | undefined,
  clauses: ExecutableNode['clauses'] = []) {
  const before = structuredClone(route.state);
  const { draft } = inspectAction(route, { ...activation, source }, question =>
    answer?.(question) ?? (question.kind === 'slot' ? select(question.candidates[0].id) : undefined));
  const composed = commitMoveDraft(route, draft);
  const direct = applyNode(route.state, directActivation(route.state, source, effect, 'self',
    clauses), route.catalog);
  return { before, composed, direct };
}

export function prepareIgnition(clauses: EffectClause[], extra: Partial<ReturnType<typeof definition>> = {},
  remaining: number[] = [90006]) {
  const effect = definition(clauses, extra);
  const start = withEffects(scene([90001, 90006, 90007, 90003, 90004], remaining), effect);
  const source = start.opening.hand[0].card.instanceId;
  return { ready: prepareCard(start, source, fieldMonster(0)), source, effect };
}
