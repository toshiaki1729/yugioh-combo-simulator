import { expect, it } from 'vitest';
import { applyOperations, getArchivedLanding, startOpening, type DeckVersion, type IdentityLayout } from '../../src/core';
import { commitBareProcedure, commitPlayerAction, getBoardCardName, listProcedureCards,
  getRouteArchive, projectBoard, recordLanding, startRouteSession } from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { catalog, db, monster, scene } from './scene';

const deck: DeckVersion = { deckId: 'partial', revision: '1', registration: 'partial',
  context: { format: 'MD' }, mainTotal: 10, entries: {
    main: [{ konamiId: 90001, copies: 3, certainty: 'exact' },
      { attributes: { kinds: ['spell', 'trap'] }, copies: 3, certainty: 'minimum' }],
    extra: [{ konamiId: 90101, copies: 1, certainty: 'exact' }],
    side: [{ konamiId: 90002, copies: 1, certainty: 'exact' }] } };
const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'partial-opening', hand: [
  { card: { kind: 'card', konamiId: 90001 }, use: 'available' },
  { card: { kind: 'entry', entryIndex: 1 }, use: 'reserved' },
  { card: { kind: 'unregistered' }, use: 'reserved' },
  { card: { kind: 'unregistered' }, use: 'available' },
  { card: { kind: 'unregistered' }, use: 'available' },
] }));
const route = valueOf(startRouteSession(deck, opening, catalog, db.getCard));

it('recovers the 34-card registered inventory after a named reveal', () => {
  const large = { ...deck, mainTotal: 40 };
  const { state } = valueOf(startOpening(large, { method: 'specified', id: 'large-opening', hand: [
    { card: { kind: 'card', konamiId: 90001 }, use: 'available' },
    { card: { kind: 'entry', entryIndex: 1 }, use: 'reserved' },
    ...Array.from({ length: 3 }, () => ({ card: { kind: 'unregistered' }, use: 'available' } as const)),
  ] }));
  const pool = state.cards.filter(row => row.location.zone === 'deck');
  const resultId = 'instance:large-draw';
  const revealed = valueOf(applyOperations(state, [
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates: pool.map(row => row.instanceId) }] },
    { kind: 'reveal', toPlayer: 'opponent', card: { instanceId: resultId, location: { zone: 'hand', player: 'self' } },
      observedInstanceId: pool.find(row => row.identity.kind === 'known')!.instanceId },
  ], { catalog, nodeId: 'node:draw-and-reveal' }));
  expect(projectBoard({ ...route, state: revealed }).decks.self)
    .toEqual({ total: 34, named: 1, kindOnly: 2, other: 31, unknown: 0 });
});

it('matches exhaustive inventory counts for overlapping candidate sets and alternative layouts', () => {
  const pool = route.state.cards.filter(row => row.location.zone === 'deck');
  const ids = pool.map(card => card.instanceId);
  const order = { knownTop: [], knownBottom: [], unordered: [0, 1, 2] };
  const cards = pool.map((card, i) => i < 3 ? card : { ...card, location: { zone: 'hand', player: 'self' } as const });
  function permutations(values: number[]): number[][] {
    return values.length ? values.flatMap(value =>
      permutations(values.filter(other => other !== value)).map(suffix => [value, ...suffix])) : [[]];
  }
  const assignments = permutations(ids.map((_, i) => i));
  for (let offset = 0; offset < 12; offset++) {
    const layouts: IdentityLayout[] = [3, 7].map(stride => ({
      domains: ids.map((_, slot) => [...new Set([0, 1, 2].map(i =>
        ids[assignments[(offset * 11 + i * stride) % assignments.length][slot]]))]),
      bindings: ids.map(() => []), orders: { self: order, opponent: order },
    }));
    const players = { ...route.state.players, self: { ...route.state.players.self, remainingDeckCount: 3 } };
    const valid = assignments.filter(assignment => layouts.some(layout =>
      assignment.every((index, slot) => layout.domains[slot].includes(ids[index]))));
    const counts = valid.map(assignment => {
      const result = { named: 0, kindOnly: 0, other: 0 };
      for (const id of assignment.slice(0, 3)) {
        const identity = pool[id].identity;
        if (identity.kind === 'known') result.named++;
        else if (identity.kind === 'anonymous' && identity.attributes.kinds) result.kindOnly++;
        else result.other++;
      }
      return result;
    });
    const named = Math.min(...counts.map(row => row.named));
    const kindOnly = Math.min(...counts.map(row => row.kindOnly));
    const other = Math.min(...counts.map(row => row.other));
    const state = { ...route.state, cards, players, layouts: { actual: layouts, self: layouts, opponent: layouts } };
    expect(projectBoard({ ...route, state }).decks.self)
      .toEqual({ total: 3, named, kindOnly, other, unknown: 3 - named - kindOnly - other });
  }
});

it('projects all partial-deck slots, an unknown draw and the subsequent reveal', () => {
  const initial = projectBoard(route);
  expect(initial.decks.self).toEqual({ total: 5, named: 2, kindOnly: 2, other: 1, unknown: 0 });
  expect(initial.decks.opponent.total).toBeNull();
  expect(initial.zones.hand.map(row => [row.displayName, row.use])).toEqual([
    ['下級', 'available'], ['魔法・罠（名前なし）', 'reserved'], ['その他', 'reserved'],
    ['その他', 'available'], ['その他', 'available'],
  ]);
  expect(initial.zones.extra[0]).toMatchObject({ displayName: 'リンク', location: { face: 'down' } });
  expect(initial.zones.side[0].displayName).toBe('魔法');
  const candidates = opening.remaining.main.map(card => card.instanceId);
  const resultId = 'instance:result';
  const context = { catalog, nodeId: 'node:test' } as const;
  const drawn = valueOf(applyOperations(route.state, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId, candidates }] }], context));
  const projected = projectBoard({ ...route, state: drawn });
  expect(projected.decks.self).toEqual({ total: 4, named: 1, kindOnly: 1, other: 0, unknown: 2 });
  expect(projected.zones.hand.find(row => row.instanceId === resultId)).toMatchObject({
    displayName: '不明なカード', isPublic: false, use: 'available', location: { zone: 'hand' },
  });
  const named = opening.remaining.main.find(card => card.identity.kind === 'known')!;
  const revealed = valueOf(applyOperations(drawn, [{ kind: 'reveal', toPlayer: 'opponent',
    observedInstanceId: named.instanceId, card: { instanceId: resultId, location: { zone: 'hand', player: 'self' } } }], context));
  expect(projectBoard({ ...route, state: revealed }).zones.hand.find(row => row.instanceId === resultId))
    .toMatchObject({ displayName: '下級', isPublic: true, knownTo: expect.arrayContaining(['self', 'opponent']) });
  expect(projectBoard({ ...route, state: revealed }).decks.self)
    .toEqual({ total: 4, named: 1, kindOnly: 2, other: 1, unknown: 0 });
  expect(projectBoard(route)).toEqual(initial);
});

it('keeps a revealed draw of a reserved copy reserved in the hand, candidates, reducer and archived landing', () => {
  const session = scene(undefined, undefined, [0]);
  const reserved = session.opening.hand[0].card.instanceId;
  const hand = { zone: 'hand', player: 'self' } as const;
  const resultId = 'instance:reserved-draw';
  const candidates = [...session.opening.remaining.main.map(row => row.instanceId), reserved];
  const next = valueOf(commitPlayerAction(session, [({ nextId }) => ({
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
    clauses: [{ clauseKey: 'test', phase: 'procedure', choices: [], status: 'applied', operations: [
      { kind: 'move', reason: 'return', cause: 'effect', card: { instanceId: reserved, location: hand },
        to: { zone: 'deck', player: 'self' } },
      { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates }] },
      { kind: 'reveal', card: { instanceId: resultId, location: hand }, toPlayer: 'opponent', observedInstanceId: reserved },
    ] }], summary: 'test', checked: 'test',
  })]));
  expect(commitBareProcedure(next, { kind: 'normal', card: resultId, destination: monster(0), materials: [] }))
    .toMatchObject({ ok: false, diagnostic: { code: 'reserved-hand-choice' } });
  expect(projectBoard(next).zones.hand.find(row => row.instanceId === resultId)?.use).toBe('reserved');
  expect(listProcedureCards(next, 'normal').map(row => row.instanceId)).not.toContain(resultId);
  const saved = readSaved(valueOf(getRouteArchive(valueOf(recordLanding(next)))));
  const landing = getArchivedLanding(valueOf(saved.nodes[0].historical), valueOf(saved.branches[0]));
  expect(landing?.cards.find(row => row.instanceId === resultId)).toMatchObject({ location: hand, use: 'reserved' });
});

it('marks an opponent hand card public only after it is revealed to self', () => {
  const card = { instanceId: 'instance:opponent', location: { zone: 'hand', player: 'opponent' } } as const;
  const started = valueOf(commitPlayerAction(route, [({ nextId }) => ({
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
    premises: [{ kind: 'introduce', cards: [{ ...card, owner: 'opponent', identity: { kind: 'known', konamiId: 90001 } }],
      assumptions: [], evidenceIds: [] }], summary: 'test', checked: 'test',
  })]));
  expect(projectBoard(started).zones.hand.find(row => row.instanceId === card.instanceId))
    .toMatchObject({ knownTo: ['opponent'], isPublic: false });
  const state = valueOf(applyOperations(started.state, [{ kind: 'reveal', card, toPlayer: 'self' }],
    { catalog, nodeId: 'node:reveal' }));
  expect(projectBoard({ ...started, state }).zones.hand.find(row => row.instanceId === card.instanceId))
    .toMatchObject({ knownTo: expect.arrayContaining(['self', 'opponent']), isPublic: true });
});

it('keeps opponent locations, ownership and face, and falls back to the card data name', () => {
  const next = valueOf(commitPlayerAction(route, [({ nextId }) => ({
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
    premises: [{ kind: 'introduce', cards: [{ instanceId: 'instance:opponent', owner: 'opponent',
      identity: { kind: 'known', konamiId: 90001 }, location: { zone: 'hand', player: 'opponent' } }],
      assumptions: [], evidenceIds: [] }],
    clauses: [{ clauseKey: 'banish', phase: 'procedure', status: 'applied', choices: [], operations: [
      { kind: 'move', reason: 'banish', cause: 'effect', card: { instanceId: 'instance:opponent',
        location: { zone: 'hand', player: 'opponent' } }, to: { zone: 'banished', player: 'opponent', face: 'up' } },
    ] }], summary: 'test', checked: 'test',
  })]));
  expect(projectBoard(next).zones.banished[0]).toMatchObject({ instanceId: 'instance:opponent',
    owner: 'opponent', location: { zone: 'banished', player: 'opponent', face: 'up' }, displayName: '下級' });
  expect(getBoardCardName({ catalog: { cards: [], evidence: [] }, getCard: db.getCard },
    { kind: 'known', konamiId: 90002 })).toBe('魔法');
});
