import { expect, expectTypeOf, it } from 'vitest';
import type {
  BranchPremise, ClauseOutcome, GameState, InstanceId, Opening, PlayerState,
  RecordedOperation, RestrictionDefinition, Selector,
} from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';
import { recordAppliedClause } from '../fixtures/routes/records';
import { findMissingReferences } from './helpers/instanceReferences';

const nodeId = 'node:ash-resolve-response';

function checkReferences(operations: ClauseOutcome['operations'], premises: BranchPremise[] = []) {
  const nodes = mediusArchive.nodes.map(node => {
    if (node.executable.id !== nodeId) return node;
    const clause = recordAppliedClause('example', 'resolution', operations);
    return {
      ...node, executable: { ...node.executable, premises, clauses: [...node.executable.clauses, clause] },
    };
  });
  return findMissingReferences({ ...mediusArchive, nodes });
}

it('binds a reveal to one of two unresolved draws and checks both instance references', () => {
  const candidates = mediusArchive.openings[0].remaining.main.slice(0, 2).map(card => card.instanceId);
  const results: InstanceId[] = ['instance:draw-one', 'instance:draw-two'];
  const draws = results.map(resultId => ({
    kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates }],
  } as const satisfies RecordedOperation));
  const reveal = {
    kind: 'reveal', card: { instanceId: results[1], location: { zone: 'hand', player: 'self' } },
    observedInstanceId: candidates[0], toPlayer: 'opponent',
  } as const satisfies RecordedOperation;
  expect(checkReferences([...draws, reveal])).toEqual([]);
  expect(checkReferences([reveal, ...draws])).toEqual([{ nodeId, instanceId: results[1] }]);
  expect(checkReferences([...draws, { ...reveal, observedInstanceId: 'instance:absent' }]))
    .toEqual([{ nodeId, instanceId: 'instance:absent' }]);
});

it('records a Special Summon filter with alternative name, archetype and Extra Deck exceptions', () => {
  const monsters: Selector = {
    side: 'actor', zones: ['hand', 'deck', 'extra', 'graveyard', 'banished', 'spellTrap',
      'monster', 'material', 'fieldSpell', 'extraMonster'], attributes: { kinds: ['monster'] },
  };
  const restriction = {
    key: 'limited-summons', forbidden: monsters, action: 'summon', methods: ['special'],
    exceptAny: [
      { ...monsters, konamiIds: [1] },
      { ...monsters, attributes: { archetypes: ['example'] } },
      { side: 'actor', zones: ['extra'] },
    ],
    starts: 'application', duration: 'endOfTurn',
  } satisfies RestrictionDefinition;
  expect(JSON.parse(JSON.stringify(restriction))).toMatchObject({
    methods: ['special'], exceptAny: [
      { konamiIds: [1] }, { attributes: { archetypes: ['example'] } }, { zones: ['extra'] },
    ],
  });
});

it('carries exact and minimum counts by name and deck section into the opening and state vocabulary', () => {
  const registration = zoodiacArchive.openings[0].registeredDeck;
  expect(registration.entries.main).toContainEqual({ konamiId: 12749, copies: 3, certainty: 'exact' });
  expect(registration.entries.extra).toContainEqual({ konamiId: 12789, copies: 1, certainty: 'minimum' });
  expectTypeOf<PlayerState['registeredDeck']>().toEqualTypeOf<Opening['registeredDeck'] | null>();
});

it('refines an existing anonymous hand card without introducing a missing instance', () => {
  const card = mediusArchive.openings[0].hand[2].card;
  expect(card.identity).toEqual({ kind: 'anonymous', attributes: {} });
  const premise: BranchPremise = {
    kind: 'assumeAttributes', instanceId: card.instanceId, attributes: { kinds: ['spell', 'trap'] },
    evidenceIds: ['medius-md'], assumptions: [],
  };
  expect(checkReferences([], [premise])).toEqual([]);
  expect(checkReferences([], [{ ...premise, instanceId: 'instance:not-in-opening' }]))
    .toEqual([{ nodeId, instanceId: 'instance:not-in-opening' }]);
});

it('retains each outstanding usage commitment alongside the consumed count', () => {
  const usage: GameState['usages'][number] = {
    subject: { scope: 'player', player: 'self', policyKey: 'limited-use' }, turn: 1, consumed: 1,
    reservations: [{ linkId: 'link:first' }, { procedureNodeId: 'node:second' }],
  };
  expect(JSON.parse(JSON.stringify(usage))).toMatchObject({
    consumed: 1, reservations: [{ linkId: 'link:first' }, { procedureNodeId: 'node:second' }],
  });
});

it('can record the same discard as an activation cost or as an effect', () => {
  const activation = mediusArchive.nodes.find(node => node.executable.id === 'node:ash-activate')!;
  const cost = activation.executable.clauses[0].operations[0];
  if (cost.kind !== 'move') throw new Error('Missing hand cost');
  const effect: RecordedOperation = { ...cost, cause: 'effect' };
  expect([cost, effect].map(({ reason, cause }) => [reason, cause])).toEqual([
    ['discard', 'cost'], ['discard', 'effect'],
  ]);
});
