import { expect, it } from 'vitest';
import { applyOperations, projectLanding, startOpening, type DeckVersion, type GameState, type Location } from '../../src/core';
import {
  createRouteBook, decodeGoalRevision, decodeRouteGoals, editRouteGoals, evaluateGoals, projectGoalKnowledge,
  readGoalRevision, saveRouteGoals, type GoalAlternative, type GoalCondition, type GoalTier,
} from '../../src/moves';
import { enterRoute, valueOf } from '../core/helpers/branchRoute';
import { scene } from './scene';

const session = scene(undefined, [90005, 90006, 90007]);
const empty = valueOf(createRouteBook(session.deck, session.opening, session.catalog));
const { route } = enterRoute();
const alternative = (konamiId: number, zone: GoalAlternative['zone'], count = 1): GoalAlternative =>
  ({ konamiId, cardName: String(konamiId), zone, count });
const condition = (...alternatives: GoalAlternative[]): GoalCondition => ({ alternatives });
const tier = (name: string, ...conditions: GoalCondition[]): GoalTier => ({ name, conditions });
function evaluate(state: GameState, tiers: GoalTier[], opening = session.opening) {
  const landing = projectLanding({ ...route, state }, route.branch, session.catalog);
  const knowledge = projectGoalKnowledge(state, opening, session.catalog, 'self');
  return evaluateGoals({ revision: 'g1', tiers }, { ...landing, knowledge: JSON.parse(JSON.stringify(knowledge)) });
}

it('adds, removes and reorders all three goal lists and preserves each revision through decoding', () => {
  const original = [tier('A', condition(alternative(90001, 'hand')))];
  let book = valueOf(saveRouteGoals(empty, original));
  const first = book.goals.head!;
  const edit = (operation: Parameters<typeof editRouteGoals>[1]) => { book = valueOf(editRouteGoals(book, operation)); };
  edit({ list: 'tiers', kind: 'add', index: 1, value: tier('B') });
  edit({ list: 'tiers', kind: 'reorder', index: 1, to: 0 });
  edit({ list: 'conditions', tier: 1, kind: 'add', index: 1, value: condition(alternative(90002, 'hand')) });
  edit({ list: 'conditions', tier: 1, kind: 'reorder', index: 1, to: 0 });
  edit({ list: 'alternatives', tier: 1, condition: 0, kind: 'add', index: 1, value: alternative(90003, 'graveyard') });
  edit({ list: 'alternatives', tier: 1, condition: 0, kind: 'reorder', index: 1, to: 0 });
  expect(readGoalRevision(book.goals)?.tiers).toEqual([tier('B'), tier('A',
    condition(alternative(90003, 'graveyard'), alternative(90002, 'hand')), ...original[0].conditions)]);
  edit({ list: 'alternatives', tier: 1, condition: 0, kind: 'remove', index: 1 });
  edit({ list: 'conditions', tier: 1, kind: 'remove', index: 1 });
  edit({ list: 'tiers', kind: 'remove', index: 0 });
  expect(readGoalRevision(book.goals)?.tiers).toEqual([tier('A', condition(alternative(90003, 'graveyard')))]);
  expect(book.goals.history).toHaveLength(10);
  expect(readGoalRevision(valueOf(decodeRouteGoals(JSON.parse(JSON.stringify(book.goals)))), first)?.tiers).toEqual(original);
  expect(decodeRouteGoals({ ...book.goals, head: 'unrecorded' })).toMatchObject({ diagnostic: { code: 'missing-entry' } });
  expect(decodeRouteGoals({ ...book.goals, history: [...book.goals.history, book.goals.history[0]] }))
    .toMatchObject({ diagnostic: { code: 'duplicate-id' } });
  expect(editRouteGoals(book, { list: 'conditions', tier: 9, kind: 'remove', index: 0 })).toMatchObject({ ok: false });
  const { count, ...withoutCount } = alternative(90001, 'hand');
  expect(valueOf(decodeGoalRevision({ revision: 'default', tiers: [{ name: 'A', conditions: [
    { alternatives: [withoutCount] }] }] })).tiers[0].conditions[0].alternatives[0].count).toBe(1);
  for (const count of [0, -1, 1.5]) expect(decodeGoalRevision({ revision: 'bad',
    tiers: [tier('test', condition(alternative(90001, 'hand', count)))] })).toMatchObject({ diagnostic: { code: 'invalid-integer' } });
  for (const zone of ['deck', 'side', 'extraMonster']) expect(decodeGoalRevision({ revision: 'bad',
    tiers: [tier('test', condition({ ...alternative(90001, 'hand'), zone: zone as GoalAlternative['zone'] }))] }))
    .toMatchObject({ diagnostic: { code: 'invalid-choice' } });
});

it('flags empty tiers and empty alternatives without a vacuous success', () => {
  const result = evaluate(session.state, [tier('A'), tier('B', condition())]);
  expect(result.highest).toBeUndefined();
  expect(result.tiers[0]).toMatchObject({ status: 'unreached', issue: 'empty-tier' });
  expect(result.tiers[1].unmet).toMatchObject([{ status: 'unreached', issue: 'empty-condition' }]);
});

it('two unknown draws from three distinct names leave one copy undecidable, two impossible, and the lower tier proven', () => {
  const candidates = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = valueOf(applyOperations(session.state, [{ kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: 'instance:first', candidates }, { kind: 'unknown', resultId: 'instance:second', candidates },
  ] }], { catalog: session.catalog, nodeId: 'node:draw' }));
  const tiers = [tier('理想', condition(alternative(90005, 'hand'))), tier('two', condition(alternative(90005, 'hand', 2))),
    tier('妥協', condition(alternative(90001, 'hand', 2))), tier('absent', condition(alternative(99999, 'hand')))];
  const result = evaluate(drawn, tiers);
  expect(result.tiers.map(row => row.status)).toEqual(['undecidable', 'unreached', 'reached', 'unreached']);
  expect(result.summary).toBe('妥協に届きました（理想は確かめられません）');
  expect(result.higherUndecidable.map(row => row.name)).toEqual(['理想']);
  const unknown = evaluate(drawn, tiers.slice(0, 1));
  expect(unknown.tiers[0].unmet[0].alternatives[0]).toMatchObject({
    code: 'goal-card-unknown', reason: '手札に特定できないカードがあります。' });
  expect(unknown.summary).toBe('確かめられません（手札に特定できないカードがあります）');
  const last = valueOf(applyOperations(drawn, [{ kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: 'instance:last', candidates },
  ] }], { catalog: session.catalog, nodeId: 'node:last' }));
  expect(evaluate(last, tiers).tiers[0].status).toBe('reached');
});

it('one draw of A or B proves their disjunction and disproves their conjunction on the same board', () => {
  const start = scene(undefined, [90005, 90006]);
  const candidates = start.opening.remaining.main.map(card => card.instanceId);
  const drawn = valueOf(applyOperations(start.state, [{ kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: 'instance:first', candidates }] }], { catalog: start.catalog, nodeId: 'node:draw' }));
  const a = alternative(90005, 'hand'), b = alternative(90006, 'hand');
  const goals = [tier('either', condition(a, b)), tier('both', condition(a), condition(b))];
  const result = evaluate(drawn, goals, start.opening);
  expect(result.tiers.map(row => row.status)).toEqual(['reached', 'unreached']);
});

it('five unnamed main-deck cards cannot be a newly named Xyz monster but could be a Main Deck monster', () => {
  const deck: DeckVersion = { ...session.deck, registration: 'partial', mainTotal: 5,
    entries: { main: [], side: [], extra: [] } };
  const { opening, state } = valueOf(startOpening(deck, { id: 'blank', method: 'sampled', random: () => 0 }));
  const monster = { ...alternative(99998, 'hand'), attributes: { kinds: ['monster'] as const } };
  const xyz = { ...alternative(99999, 'hand'), attributes: { ...monster.attributes, monsterTypes: ['xyz'] } };
  const result = evaluate(state, [tier('extra', condition(xyz)), tier('main', condition(monster))], opening);
  expect(result.tiers.map(row => row.status)).toEqual(['unreached', 'undecidable']);
});

it('counts two graveyard copies, a controlled opposing monster, any-of across zones and only face-up Extra', () => {
  const field: Location = { zone: 'extraMonster', controller: 'self', slot: 0, face: 'up',
    position: 'attack', occurrenceId: 'occurrence:field' };
  const locations: Location[] = [{ zone: 'graveyard', player: 'self' }, { zone: 'graveyard', player: 'self' },
    field, { zone: 'extra', player: 'self', face: 'up' }, { zone: 'banished', player: 'opponent', face: 'up' }];
  const state: GameState = { ...session.state, cards: session.state.cards.map((card, i) => ({
    ...card, location: locations[i] ?? card.location, owner: i === 2 ? 'opponent' : card.owner, knownTo: ['self'] })) };
  const result = evaluate(state, [
    tier('yes', condition(alternative(90001, 'graveyard', 2)), condition(alternative(90002, 'monster')),
      condition(alternative(90004, 'banished'), alternative(90002, 'field')), condition(alternative(90003, 'extra'))),
    tier('three', condition(alternative(90001, 'graveyard', 3))), tier('hidden extra', condition(alternative(90101, 'extra'))),
    tier('opposing banish', condition(alternative(90004, 'banished'))),
  ]);
  expect(result.tiers.map(row => row.status)).toEqual(['reached', 'unreached', 'unreached', 'unreached']);
});
