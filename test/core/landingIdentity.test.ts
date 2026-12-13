import { describe, expect, it } from 'vitest';
import {
  compareLandings, createFieldOccurrenceId, type FieldPlacement, type InstanceId, type Landing, type NodeId,
} from '../../src/core';
import { valueOf } from './helpers/branchRoute';
import { graveyard, monster } from './helpers/reducerBoards';

function makeLanding(startsAt: NodeId, sourceId: InstanceId = 'instance:first', slot = 1) {
  function placeMonster(instanceId: InstanceId, slot: number, entryIndex: number) {
    const placement = monster({ instanceId, location: graveyard }, slot);
    const occurrenceId = createFieldOccurrenceId(startsAt, entryIndex, instanceId);
    return { instanceId, location: { ...placement, occurrenceId } };
  }
  const target = placeMonster('instance:target', 0, 0);
  const source = placeMonster(sourceId, slot, 1);
  const occurrence = { instanceId: target.instanceId, occurrenceId: target.location.occurrenceId };
  const card = { owner: 'self', identity: { kind: 'known', konamiId: 90001 },
    displayName: '90001' } as const;
  return {
    cards: [
      { ...card, ...target }, { ...card, ...source },
      { ...card, instanceId: 'instance:material', location: { zone: 'material', host: occurrence } },
    ],
    usages: [{ subject: { scope: 'occurrence', player: 'self', policyKey: 'limit', occurrence },
      turn: 1, consumed: 1, reservations: [] }],
    restrictions: [{ id: `lock-${startsAt}`, startsAt, source, player: 'self',
      definition: { key: 'lock', action: 'summon', starts: 'application', duration: 'endOfTurn',
        forbidden: { zones: ['extra'], side: 'actor' } } }],
    negatedEffects: [{ occurrence, duration: 'endOfTurn', source, startsAt, turn: 1 }],
    declarations: [], manualNodeIds: [], interruptionDetails: [], unresolved: [],
  } as const satisfies Landing;
}

const before = makeLanding('node:original');
const after = makeLanding('node:alternative');
const unchanged = { removed: [], added: [] };

describe('a monster and the records referring to its appearance', () => {
  const [host, source, material] = before.cards;
  const attack = host.location;
  const defense = { ...attack, position: 'defense' } as const;
  const extra = { zone: 'extraMonster', slot: 0, controller: 'self', position: 'attack',
    face: 'up', occurrenceId: attack.occurrenceId } as const;
  const restriction = before.restrictions[0];
  const limit = { ...restriction, source: { instanceId: host.instanceId, location: attack },
    definition: { ...restriction.definition,
      forbidden: { side: 'actor', zones: ['monster'], relation: 'effectSource' } } } as const;

  function withHost(location: FieldPlacement): Landing {
    return { ...before, cards: [{ ...host, location }, source, material], restrictions: [limit] };
  }

  const original = withHost(attack);
  const returned: Landing = { ...original,
    cards: [after.cards[0], source, { ...material, location: graveyard }], negatedEffects: [] };
  const sameReferences = { materials: unchanged, usages: unchanged, restrictions: unchanged,
    negatedEffects: unchanged };
  it.each([
    { change: 'position', left: original, right: withHost(defense),
      zones: ['monster'], expected: sameReferences },
    { change: 'face', left: withHost(defense), right: withHost({ ...defense, face: 'down' }),
      zones: ['monster'], expected: sameReferences },
    { change: 'slot', left: original, right: withHost({ ...attack, slot: 2 }),
      zones: ['monster'], expected: sameReferences },
    { change: 'zone', left: original, right: withHost(extra),
      zones: ['monster', 'extraMonster'], expected: sameReferences },
    { change: 'controller', left: withHost(extra), right: withHost({ ...extra, controller: 'opponent' }),
      zones: ['extraMonster'], expected: sameReferences },
    { change: 're-entry in the same slot', left: original, right: returned,
      zones: ['material', 'graveyard'], expected: {
        materials: { removed: [material], added: [] },
        usages: { removed: original.usages, added: returned.usages },
        restrictions: { removed: [limit], added: [limit] },
        negatedEffects: { removed: original.negatedEffects, added: [] },
      } },
  ])('compares $change', ({ left, right, zones, expected }) => {
    const difference = valueOf(compareLandings(left, right));
    const { materials, usages, restrictions, negatedEffects } = difference;
    expect({ materials, usages, restrictions, negatedEffects }).toEqual(expected);
    expect(difference.zones.map(row => row.zone)).toEqual(zones);
    const changed = zones.includes('material') ? material.instanceId : host.instanceId;
    for (const side of ['removed', 'added'] as const) {
      expect(difference.zones.flatMap(row => row[side].map(card => card.instanceId))).toEqual([changed]);
    }
  });
});

it('compares identical field cards, material hosts and effects across independently recorded branches', () => {
  const difference = valueOf(compareLandings(before, after));
  expect(difference).toMatchObject({
    zones: [], materials: unchanged, usages: unchanged, restrictions: unchanged, negatedEffects: unchanged,
  });
});

it('compares a fieldEntry restriction by the live source and affected player across positions and slots', () => {
  function projectRestriction(landing: ReturnType<typeof makeLanding>, placement: FieldPlacement) {
    const [target, source, material] = landing.cards;
    const [rule] = landing.restrictions;
    const definition = { ...rule.definition, starts: 'fieldEntry', duration: 'whileFaceUp' } as const;
    const moved = { ...source, location: placement };
    return { ...landing, cards: [target, moved, material], restrictions: [{
      ...rule, definition, player: placement.controller,
      source: { instanceId: source.instanceId, location: placement },
    }] } satisfies Landing;
  }
  const original = projectRestriction(before, before.cards[1].location);
  const location = after.cards[1].location;
  for (const placement of [{ ...location, position: 'defense' }, { ...location, slot: 2 }] as const) {
    const changed = projectRestriction(after, placement);
    const difference = valueOf(compareLandings(original, changed));
    expect(difference.zones).toEqual([
      { zone: 'monster', removed: [original.cards[1]], added: [changed.cards[1]] },
    ]);
    expect(difference.restrictions).toEqual(unchanged);
  }
  const copy = makeLanding('node:alternative', 'instance:second');
  for (const changed of [
    projectRestriction(copy, copy.cards[1].location),
    projectRestriction(after, { ...location, controller: 'opponent', player: 'opponent' }),
  ]) {
    expect(valueOf(compareLandings(original, changed)).restrictions)
      .toEqual({ removed: original.restrictions, added: changed.restrictions });
  }
});

it.each([
  ['the same source re-entering another slot', makeLanding('node:alternative', 'instance:first', 2)],
  ['another copy in the same slot', makeLanding('node:alternative', 'instance:second')],
] as const)('keeps the original cards and effects in differences for %s', (_, changed) => {
  const difference = valueOf(compareLandings(before, changed));
  expect(difference.zones).toEqual([
    { zone: 'monster', removed: [before.cards[1]], added: [changed.cards[1]] },
  ]);
  expect(difference.restrictions).toEqual({ removed: before.restrictions, added: changed.restrictions });
  expect(difference.negatedEffects).toEqual({ removed: before.negatedEffects, added: changed.negatedEffects });
  expect(difference.usages).toEqual(unchanged);
});

it.each([
  { position: 'defense' },
  { face: 'down', position: 'defense' },
  { player: 'opponent', controller: 'opponent' },
] as const)('preserves a change of field state %o', placement => {
  const [target, source, material] = after.cards;
  const moved = { ...source, location: { ...source.location, ...placement } };
  const difference = valueOf(compareLandings(before, { ...after, cards: [target, moved, material] }));
  expect(difference.zones).toEqual([
    { zone: 'monster', removed: [before.cards[1]], added: [moved] },
  ]);
});

it('distinguishes use before a card left the field from use since its return to the same slot', () => {
  const returned = { ...after, usages: before.usages };
  const difference = valueOf(compareLandings(returned, after));
  expect(difference.zones).toEqual([]);
  expect(difference.usages).toEqual({ removed: returned.usages, added: after.usages });
});

it('distinguishes a restriction on the current appearance from one on a previous appearance', () => {
  const [restriction] = after.restrictions;
  const definition = { ...restriction.definition,
    forbidden: { side: 'actor', zones: ['monster'], relation: 'effectSource' } } as const;
  const active = { ...restriction, definition };
  const prior = { ...before.restrictions[0], definition };
  const current = { ...after, restrictions: [active] };
  const returned = { ...after, restrictions: [prior] };
  const difference = valueOf(compareLandings(returned, current));
  expect(difference.zones).toEqual([]);
  expect(difference.restrictions).toEqual({ removed: [prior], added: [active] });
  const sameLimit = valueOf(compareLandings({ ...after, restrictions: before.restrictions }, after));
  expect(sameLimit.restrictions).toEqual(unchanged);
});

it('retains the identity of a material host, usage subject and negated monster', () => {
  const [target, source, material] = after.cards;
  const occurrence = { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId };
  const moved = { ...material, location: { ...material.location, host: occurrence } };
  const [usage] = after.usages;
  const changed: Landing = {
    ...after, cards: [target, source, moved],
    usages: [{ ...usage, subject: { ...usage.subject, occurrence } }],
    negatedEffects: [{ ...after.negatedEffects[0], occurrence }],
  };
  const difference = valueOf(compareLandings(before, changed));
  expect(difference.materials).toEqual({ removed: [before.cards[2]], added: [moved] });
  expect(difference.usages).toEqual({ removed: before.usages, added: changed.usages });
  expect(difference.negatedEffects).toEqual({ removed: before.negatedEffects, added: changed.negatedEffects });
  expect(difference.restrictions).toEqual(unchanged);
});

it('preserves different usage counts, restriction definitions and negation periods', () => {
  const [restriction] = after.restrictions;
  const changed: Landing = {
    ...after,
    usages: [{ ...after.usages[0], consumed: 2 }],
    restrictions: [{ ...restriction, definition: { ...restriction.definition, methods: ['fusion'] } }],
    negatedEffects: [{ ...after.negatedEffects[0], duration: 'endOfChain' }],
  };
  const difference = valueOf(compareLandings(before, changed));
  expect(difference.zones).toEqual([]);
  expect(difference.usages).toEqual({ removed: before.usages, added: changed.usages });
  expect(difference.restrictions).toEqual({ removed: before.restrictions, added: changed.restrictions });
  expect(difference.negatedEffects).toEqual({ removed: before.negatedEffects, added: changed.negatedEffects });
});
