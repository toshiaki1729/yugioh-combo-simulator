import { expect, it } from 'vitest';
import {
  applyOperations as evaluateOperations, createFieldOccurrenceId, decodeGameState, MAX_IDENTITY_LAYOUTS, queryDeckPresence as evaluatePresence, readArchive,
  type CardAttributes, type CardOutcome, type DeckVersion, type GameState, type InstanceId, type RecordedOperation,
} from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';
import { fullDeck, start } from './helpers/openingDecks';
import { context, decodeOperation, hand, move, specify } from './helpers/reducerBoards';

// These fixtures exercise the saved identity-layout rules of evaluator 6.
function applyOperations(
  state: GameState, operations: readonly RecordedOperation[], input: typeof context,
) {
  return evaluateOperations(state, operations, { ...input, evaluator: '6' });
}

function apply(state: GameState, ...operations: RecordedOperation[]) {
  const result = applyOperations(state, operations, context);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
  return result.value;
}

function expectFailure(
  state: GameState, operations: RecordedOperation[], code: string,
  status = 'ルール上不可能', index = 0,
) {
  const before = structuredClone(state);
  const result = applyOperations(state, operations, context);
  expect(result).toMatchObject({ ok: false, status, diagnostic: { code, nodeId: context.nodeId } });
  if (result.ok) throw Error('Expected refusal');
  expect(result.diagnostic.path.slice(0, 2)).toEqual(['operations', index]);
  expect(state).toEqual(before);
}

function queryDeckPresence(...args: Parameters<typeof evaluatePresence>) {
  const [state, id, catalog, player, viewer, name, excluded] = args;
  return evaluatePresence(state, id, catalog, player, viewer, name, excluded, '6');
}

const [nameA, nameB, filler] = [90001, 90002, 90003];
const catalog = { ...context.catalog, cards: context.catalog.cards.map(card =>
  ({ ...card, name: card.konamiId === nameA ? '試験用の甲' : String(card.konamiId) })) };
const opening = specify(Array.from({ length: 5 }, () => ({ kind: 'card' as const, konamiId: filler })));
const deck = { zone: 'deck', player: 'self' } as const;

function open(names: number[]) {
  const counts = new Map<number, number>([[filler, 5]]);
  for (const id of names) counts.set(id, (counts.get(id) ?? 0) + 1);
  const version = { ...fullDeck, mainTotal: 5 + names.length, entries: {
    main: [...counts].map(([konamiId, copies]) => ({ konamiId, copies })), side: [], extra: [],
  } };
  return start(version, opening).state;
}

function deckIds(state: GameState) {
  return state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
}

function draw(...results: CardOutcome[]): RecordedOperation {
  return { kind: 'draw', player: 'self', results };
}

function unknown(resultId: InstanceId, candidates: InstanceId[]): CardOutcome {
  return { kind: 'unknown', resultId, candidates };
}

function reveal(resultId: InstanceId, observedInstanceId: InstanceId, toPlayer: 'self' | 'opponent' = 'self'): RecordedOperation {
  return { kind: 'reveal', card: { instanceId: resultId, location: hand }, toPlayer, observedInstanceId };
}

function presence(state: GameState, id = nameA, viewer: 'self' | 'opponent' = 'self') {
  return queryDeckPresence(state, id, catalog, 'self', viewer);
}

it('replays each outcome kind twice from the opening without randomness', () => {
  const state = open([nameA, nameB, nameB]);
  const ids = deckIds(state);
  for (const kind of ['sampled', 'specified', 'unknown'] as const) {
    const order = kind === 'unknown' ? { unordered: ids, knownTop: [], knownBottom: [] }
      : { unordered: [], knownTop: [ids[2], ids[1], ids[0]], knownBottom: [] };
    const results: CardOutcome[] = kind === 'unknown'
      ? [unknown('instance:first', ids), unknown('instance:second', ids)]
      : [{ kind, instanceId: ids[2] }, { kind, instanceId: ids[1] }];
    const records: RecordedOperation[] = [{ kind: 'shuffle', outcome: kind, player: 'self', order },
      draw(results[0]), { kind: 'banishTop', player: 'self', face: 'up', results: [results[1]] }];
    const decoded = records.map(decodeOperation);
    expect(decoded).toEqual(records);
    const first = apply(state, ...decoded);
    expect(apply(state, ...decoded)).toStrictEqual(first);
    expect(decodeGameState(JSON.parse(JSON.stringify(first)))).toEqual({ ok: true, value: first });
    expect(first.players.self.remainingDeckCount).toBe(1);
    expect(first.cards).toHaveLength(state.cards.length);
  }
});

it('distinguishes the last known copy from a private or unspecified draw', () => {
  const state = open([nameA, nameB, nameB]);
  const ids = deckIds(state);
  expect(presence(state)).toEqual({ presence: 'present' });
  const known = apply(state, draw({ kind: 'specified', instanceId: ids[0] }));
  expect(presence(known)).toEqual({ presence: 'absent' });
  expect(presence(known, nameA, 'opponent').presence).toBe('undetermined');
  const shown = apply(known, reveal(ids[0], ids[0], 'opponent'));
  expect(presence(shown, nameA, 'opponent').presence).toBe('absent');
  const hidden = apply(state, draw(unknown('instance:draw', ids)));
  expect(presence(hidden)).toMatchObject({ presence: 'undetermined', status: '情報不足',
    diagnostic: { code: 'deck-presence-unknown', reason: '「試験用の甲」がデッキに何枚残っているか分かりません。' } });
  expect(presence(hidden, nameB)).toEqual({ presence: 'present' });
  expect(hidden.cards.find(card => card.instanceId === 'instance:draw')?.identity)
    .toEqual({ kind: 'unresolved', candidates: ids });
});

it('distinguishes exact from minimum registration after the last registered copy leaves', () => {
  for (const certainty of ['exact', 'minimum'] as const) {
    const version: DeckVersion = { ...fullDeck, registration: 'partial', mainTotal: 7, entries: {
      main: [{ konamiId: nameA, copies: 1, certainty }, { konamiId: filler, copies: 5, certainty: 'exact' }],
      extra: [], side: [],
    } };
    const state = start(version, opening).state;
    const [named] = deckIds(state);
    expect(presence(state)).toEqual({ presence: 'present' });
    expect(presence(apply(state, draw({ kind: 'sampled', instanceId: named }))).presence)
      .toBe(certainty === 'exact' ? 'absent' : 'undetermined');
  }
});

it('excludes incompatible anonymous slots from a minimum count', () => {
  const state = start({ ...fullDeck, registration: 'partial', mainTotal: 6, entries: {
    main: [{ konamiId: filler, copies: 5, certainty: 'exact' },
      { attributes: { kinds: ['spell', 'trap'] }, copies: 1, certainty: 'minimum' }],
    extra: [], side: [],
  } }, opening).state;
  expect(presence(state, nameA)).toEqual({ presence: 'absent' });
});

it('checks each known attribute of an anonymous slot and infers monster kind from Pendulum', () => {
  const named = { kinds: ['monster'] as const, race: 'warrior', attribute: 'light', level: 4, rank: 3 };
  const definitions = { ...catalog, cards: catalog.cards.map(card =>
    card.konamiId === nameA ? { ...card, attributes: named } : card) };
  const anonymous = (attributes: CardAttributes) =>
    start({ ...fullDeck, registration: 'partial', mainTotal: 6, entries: {
      main: [{ konamiId: filler, copies: 5, certainty: 'exact' },
        { attributes, copies: 1, certainty: 'minimum' }], extra: [], side: [],
    } }, opening).state;
  for (const mismatch of [{ race: 'dragon' }, { attribute: 'dark' }, { level: 5 }, { rank: 4 }]) {
    expect(queryDeckPresence(anonymous(mismatch), nameA, definitions).presence).toBe('absent');
  }
  expect(queryDeckPresence(anonymous(named), nameA, definitions).presence).toBe('undetermined');
  const spell = { ...catalog, cards: catalog.cards.map(card => card.konamiId === nameA
    ? { ...card, attributes: { kinds: ['spell' as const] } } : card) };
  expect(queryDeckPresence(anonymous({ monsterTypes: ['pendulum'] }), nameA, spell).presence).toBe('absent');
});

it('derives the owner of a mixed-owner draw and the destination of a face-down banish', () => {
  const original = open([nameA, nameB]);
  const [a, b] = deckIds(original);
  const state = { ...original, cards: original.cards.map(card => card.instanceId === b
    ? { ...card, owner: 'opponent' as const } : card) };
  const r = 'instance:result';
  const hidden = apply(state, draw(unknown(r, [a,b])));
  expect(hidden.cards.find(card => card.instanceId === r)?.owner).toBeNull();
  expectFailure(hidden, [move({ instanceId: r, location: hand },
    { zone: 'graveyard', player: 'self' }, 'discard', 'cost')], 'card-owner-unknown', '情報不足');
  const shown = apply(hidden, reveal(r, b));
  expect(shown.cards.find(card => card.instanceId === r)).toMatchObject({ owner: 'opponent', location: hand });
  const known = apply(state, { kind: 'banishTop', player: 'self', face: 'down',
    results: [{ kind: 'sampled', instanceId: b }] });
  expect(known.cards.find(card => card.instanceId === b)).toMatchObject({
    owner: 'opponent', location: { zone: 'banished', player: 'opponent', face: 'down' }, knownTo: ['opponent'],
  });
  const record = { kind: 'banishTop', player: 'self', face: 'down', results: [
    { kind: 'unknown', resultId: r, candidates: [a,b], owner: 'opponent' },
  ] } as const;
  const banished = apply(state, decodeOperation(record));
  expect(banished.cards.find(card => card.instanceId === r)).toMatchObject({
    owner: 'opponent', location: { zone: 'banished', player: 'opponent', face: 'down' } });
  const mixed = apply(state, { ...record, results: [unknown(r, [a,b])] });
  const located = mixed.cards.find(card => card.instanceId === r)!;
  expect(located.location).toEqual({ zone: 'banished', player: null, face: 'down' });
  const { instanceId, owner, identity, location } = located;
  const landingCard = { instanceId, owner, identity, location, displayName: 'カード名不明' };
  const nodes = mediusArchive.nodes.map(node => !node.historical.landing ? node : {
    ...node, historical: { ...node.historical, landing: { ...node.historical.landing, cards: [landingCard] } },
  });
  const archive = readArchive(JSON.parse(JSON.stringify({ ...mediusArchive, nodes })));
  if (!archive.ok) throw new Error(archive.diagnostic.reason);
  expect(archive.value.diagnostics).toEqual([]);
  const archived = archive.value.nodes.find(node => node.historical.ok && node.historical.value.landing);
  expect(archived?.historical).toMatchObject({ ok: true, value: { landing: { cards: [landingCard] } } });
  const observed = { kind: 'reveal', toPlayer: 'opponent', observedInstanceId: b } as const;
  expectFailure(mixed, [{ ...observed, card: { instanceId: r,
    location: { zone: 'banished', player: 'self', face: 'down' } } }], 'observation-invalid');
  const resolved = apply(mixed, { ...observed, card: { instanceId: r,
    location: { zone: 'banished', player: 'opponent', face: 'down' } } });
  expect(resolved.cards.find(card => card.instanceId === r)).toMatchObject({
    owner: 'opponent', location: { zone: 'banished', player: 'opponent', face: 'down' } });
});

it('Normal Summons a shared known CID before observing the physical copy', () => {
  const state = open([nameA, nameA, nameB]);
  const [a,b,c] = deckIds(state);
  const r = 'instance:twins';
  const drawn = apply(state, draw(unknown(r, [a,b])));
  const to = { zone: 'monster', slot: 0, controller: 'self', player: 'self', position: 'attack', face: 'up',
    occurrenceId: createFieldOccurrenceId('node:test', 0, r) } as const;
  const summoned = apply(drawn, { kind: 'summon', method: 'normal', card: { instanceId: r, location: hand }, to, materials: [] });
  expect(summoned.cards.find(card => card.instanceId === r)).toMatchObject({
    identity: { kind: 'known', konamiId: nameA }, possibleInstances: { actual: [a,b] }, location: to,
  });
  for (const id of [a,b,c]) expect(applyOperations(summoned, [{ kind: 'reveal', card: { instanceId: r, location: to },
    toPlayer: 'opponent', observedInstanceId: id }], context).ok).toBe(id !== c);
});

it('rejects an individually infeasible candidate in an otherwise matchable snapshot', () => {
  const state = open([nameA, nameB]);
  const [a,b] = deckIds(state);
  const drawn = apply(state, draw({ kind: 'specified', instanceId: a }));
  expect(presence(drawn).presence).toBe('absent');
  const saved = JSON.parse(JSON.stringify(drawn));
  const slot = drawn.cards.findIndex(card => card.instanceId === b);
  saved.layouts.self[0].domains[slot].push(a);
  expect(decodeGameState(saved)).toMatchObject({ ok: false, diagnostic: {
    code: 'invalid-identity-layout', path: ['layouts', 'self', 0, 'domains', slot],
  } });
});

it('collapses interchangeable copies without losing a later physical observation', () => {
  const state = open([nameA, nameA]);
  const ids = deckIds(state);
  const r = 'instance:r', s = 'instance:s';
  const drawn = apply(state, draw(unknown(r, ids), unknown(s, ids)));
  const layout = drawn.layouts!.actual[0];
  const concrete = [ids, [...ids].reverse()].map(([first, second]) => ({ ...layout, domains:
    layout.domains.map((row, slot) => {
      if (drawn.cards[slot].instanceId === r) return [first];
      return drawn.cards[slot].instanceId === s ? [second] : row;
    }) }));
  const saved = decodeGameState({ ...drawn, layouts: { ...drawn.layouts!, actual: concrete } });
  if (!saved.ok) throw new Error(saved.diagnostic.reason);
  const merged = apply(saved.value, { kind: 'shuffle', player: 'self', outcome: 'unknown' });
  expect(merged.layouts?.actual).toHaveLength(1);
  expect(merged.limitedViews).toBeUndefined();
  for (const first of ids) {
    for (const second of ids) expect(applyOperations(merged, [reveal(r, first), reveal(s, second)], context).ok)
      .toBe(first !== second);
  }
});

it('preserves correlations between three copies when only half their permutations occurred', () => {
  const state = open([nameA, nameA, nameA]);
  const ids = deckIds(state);
  const aliases: InstanceId[] = ['instance:first', 'instance:second', 'instance:third'];
  const drawn = apply(state, draw(...aliases.map(id => unknown(id, ids))));
  const permutations = ids.flatMap(first => ids.filter(id => id !== first)
    .map(second => [first, second, ids.find(id => id !== first && id !== second)!]));
  for (const worlds of [permutations, [permutations[0], permutations[3], permutations[4]]]) {
    const original = drawn.layouts!.actual[0];
    const layouts = worlds.map(world => ({ ...original, domains: original.domains.map((row, i) => {
      const index = aliases.indexOf(drawn.cards[i].instanceId);
      return index < 0 ? row : [world[index]];
    }) }));
    const saved = decodeGameState({ ...drawn, layouts: { ...drawn.layouts!, actual: layouts } });
    if (!saved.ok) throw new Error(saved.diagnostic.reason);
    const compact = apply(saved.value, { kind: 'shuffle', player: 'self', outcome: 'unknown' });
    if (worlds === permutations) expect(compact.layouts?.actual).toHaveLength(1);
    expect(compact.limitedViews).toBeUndefined();
    for (const world of permutations) {
      expect(applyOperations(compact, aliases.map((alias, i) => reveal(alias, world[i])), context).ok)
        .toBe(worlds.includes(world));
    }
  }
});

it('caps only the opponent viewpoint and distinguishes a private return from a public reveal', () => {
  const state = open(Array.from({ length: 30 }, (_, i) => 92000 + i));
  const ids = deckIds(state);
  const draws = ids.slice(0, 18).map((id, i) => draw(unknown(`instance:hidden${i}`, [id])));
  const handState = apply(state, ...draws);
  for (const i of [0, 1]) {
    const returned = apply(handState, move({ instanceId: ids[i], location: hand }, deck, 'return', 'effect'));
    expect(returned.limitedViews).toEqual(['opponent']);
    expect(returned.layouts?.actual).toHaveLength(1);
    expect(presence(returned, 92000 + i).presence).toBe('present');
    for (const name of [92000, 92001]) {
      expect(presence(returned, name, 'opponent').presence).toBe('undetermined');
    }
    const shown = apply(returned, { kind: 'reveal', card: { instanceId: ids[i], location: deck },
      toPlayer: 'opponent', observedInstanceId: ids[i] });
    expect(presence(shown, 92000 + i, 'opponent').presence).toBe('present');
    expect(presence(shown, 92001 - i, 'opponent').presence).toBe('undetermined');
  }
});

it('replays 200 operations on a 40-card opening with two ambiguous returns and searches', () => {
  const state = open(Array.from({ length: 35 }, (_, i) => 91000 + Math.floor(i / 3)));
  const ids = deckIds(state);
  const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const;
  const operations: RecordedOperation[] = [
    ...Array.from({ length: 27 }, (_, i) => draw(unknown(`instance:draw${i}`, ids))),
    move({ instanceId: ids[0], location: hand }, deck, 'return', 'effect'), shuffle,
    move({ instanceId: ids[1], location: hand }, deck, 'return', 'effect'), shuffle,
    move({ instanceId: ids[0], location: deck }, hand, 'addToHand', 'effect'),
    move({ instanceId: ids[1], location: deck }, hand, 'addToHand', 'effect'),
  ];
  while (operations.length < 200) operations.push(shuffle);
  const started = performance.now();
  let current = state;
  let peak = 0;
  for (const operation of operations) {
    current = apply(current, operation);
    peak = Math.max(peak, ...Object.values(current.layouts!).map(entries => entries.length));
  }
  expect(current.players.self.remainingDeckCount).toBe(8);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(peak).toBeLessThan(MAX_IDENTITY_LAYOUTS);
  expect(current.limitedViews).toContain('actual');
  const loaded = decodeGameState(JSON.parse(JSON.stringify(current)));
  expect(loaded).toEqual({ ok: true, value: current });
});

it('checks capped draw-return histories against concrete copies after saving and forking', () => {
  const names = [nameA, nameB, 90004, 90005];
  const state = open(names);
  const ids = deckIds(state);
  const [a,b,c] = ids;
  const first = 'instance:cycle0', last = 'instance:last';
  let current = state;
  let worlds: InstanceId[][] = [[]];
  for (let i = 0; i < 6; i++) {
    const result: InstanceId = `instance:cycle${i}`;
    const candidates = i === 0 ? [a,b] : [a,b,c];
    worlds = worlds.flatMap(world => candidates.map(id => [...world, id]));
    current = apply(current, draw(unknown(result, candidates)),
      move({ instanceId: result, location: hand }, deck, 'return', 'effect'),
      { kind: 'shuffle', player: 'self', outcome: 'unknown' });
    expect(Object.values(current.layouts!).every(entries => entries.length <= MAX_IDENTITY_LAYOUTS)).toBe(true);
  }
  expect(current.limitedViews).toContain('actual');
  const saved = decodeGameState(JSON.parse(JSON.stringify(current)));
  if (!saved.ok) throw new Error(saved.diagnostic.reason);
  const specified = apply(saved.value, { kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [ids[3], a, b, c], knownBottom: [], unordered: [] } });
  const reordered = decodeGameState(JSON.parse(JSON.stringify(specified)));
  if (!reordered.ok) throw new Error(reordered.diagnostic.reason);
  expectFailure(reordered.value, [draw({ kind: 'specified', instanceId: a })], 'deck-outcome-invalid');
  const taken = apply(reordered.value, draw(unknown('instance:knownTop', ids),
    unknown('instance:nextTop', [a,b,c])));
  expect(taken.cards.find(card => card.instanceId === 'instance:knownTop')?.possibleInstances?.actual).toEqual([ids[3]]);
  expect(taken.cards.find(card => card.instanceId === 'instance:nextTop')?.possibleInstances?.actual).toEqual([a]);
  const parent = apply(saved.value, draw(unknown(last, [a,b,c])));
  expect(presence(parent, names[3]).presence).toBe('present');
  expect(presence(parent, filler).presence).toBe('absent');
  expect(presence(parent, nameA)).toMatchObject({ presence: 'undetermined', status: '情報不足' });
  expect(apply(parent, { kind: 'payLifePoints', player: 'self', amount: 100 }).players.self.lifePoints).toBe(7900);
  expectFailure(parent, [draw(unknown(first, [a,b]))], 'result-id-used');
  expectFailure(parent, [draw({ kind: 'specified', instanceId: 'instance:never-issued' })], 'deck-outcome-invalid');
  expectFailure(parent, [reveal('instance:never-issued', a)], 'instance-not-in-origin');
  const endings = worlds.flatMap(world => [a,b,c].map(top => ({ world, top })));
  let certified = 0, unavailable = 0;
  for (const top of ids) {
    for (const original of ids) {
      for (const location of [hand, deck]) {
        const possible = endings.filter(entry => entry.top === top && entry.world[0] === original
          && (location === hand) === (entry.top === original));
        const attempt = applyOperations(parent, [reveal(last, top), {
          kind: 'reveal', card: { instanceId: first, location }, observedInstanceId: original, toPlayer: 'self',
        }], context);
        if (!attempt.ok) {
          if (possible.length) {
            expect(attempt.status).toBe('情報不足');
            unavailable++;
          }
          continue;
        }
        expect(possible.length).toBeGreaterThan(0);
        for (const [index, name] of names.entries()) {
          const answer = presence(attempt.value, name).presence;
          if (answer !== 'undetermined') expect(answer === 'present').toBe(top !== ids[index]);
        }
        certified++;
      }
    }
  }
  expect(certified).toBeGreaterThan(0);
  expect(unavailable).toBeGreaterThan(0);
});

it.each(['self', 'opponent'] as const)('keeps the issued %s owner through a capped save and redraw', owner => {
  const initial = open([nameA, nameB, 90004, 90005]);
  const ids = deckIds(initial);
  const state = { ...initial, cards: initial.cards.map(card => ids.slice(2).includes(card.instanceId)
    ? { ...card, owner: 'opponent' as const } : card) };
  const resultId = 'instance:owned';
  const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const;
  const fromHand = { instanceId: resultId, location: hand } as const;
  const destination = { zone: 'banished', player: null, face: 'down' } as const;
  const first = apply(state, draw({ kind: 'unknown', resultId, candidates: ids, owner }),
    move(fromHand, deck, 'place', 'effect'), shuffle);
  let capped = first;
  for (let i = 0; i < 6; i++) {
    const id: InstanceId = `instance:cycle${i}`;
    capped = apply(capped, draw(unknown(id, ids)), move({ instanceId: id, location: hand }, deck, 'place', 'effect'), shuffle);
  }
  expect(capped.limitedViews).toContain('actual');
  expectFailure(capped, [draw({ kind: 'unknown', resultId: 'instance:contradiction', candidates: [resultId],
    owner: owner === 'self' ? 'opponent' : 'self' })], 'deck-outcome-invalid');
  const corrupt = JSON.parse(JSON.stringify(capped));
  corrupt.resultOwners.find((entry: { resultId: string }) => entry.resultId === resultId).owner =
    owner === 'self' ? 'opponent' : 'self';
  expect(decodeGameState(corrupt)).toMatchObject({ ok: false, diagnostic: { code: 'invalid-identity-layout' } });
  delete corrupt.resultOwners;
  const legacy = decodeGameState(corrupt);
  if (!legacy.ok) throw new Error(legacy.diagnostic.reason);
  const legacyDraw = apply(legacy.value, draw({ kind: 'specified', instanceId: resultId }));
  expectFailure(legacyDraw, [move(fromHand, destination, 'banish', 'effect')], 'card-owner-unknown', '情報不足');
  const alias = 'instance:next-owned';
  const withAlias = apply(capped, draw(unknown(alias, [resultId])),
    move({ instanceId: alias, location: hand }, deck, 'place', 'effect'), shuffle);
  const nextSave = decodeGameState(JSON.parse(JSON.stringify(withAlias)));
  if (!nextSave.ok) throw new Error(nextSave.diagnostic.reason);
  const selected = apply(nextSave.value, draw({ kind: 'specified', instanceId: alias }));
  expect(selected.cards.find(card => card.instanceId === alias)?.owner).toBe(owner);
  for (const parent of [capped, first]) {
    const saved = decodeGameState(JSON.parse(JSON.stringify(parent)));
    if (!saved.ok) throw new Error(saved.diagnostic.reason);
    const redrawn = apply(saved.value, draw({ kind: 'specified', instanceId: resultId }));
    expectFailure(redrawn, [move(fromHand, destination, 'banish', 'effect')], 'destination-owner-mismatch');
    expect(redrawn.cards.find(card => card.instanceId === resultId)?.owner).toBe(owner);
    const banished = apply(redrawn, move(fromHand, { ...destination, player: owner }, 'banish', 'effect'));
    expect(banished.cards.find(card => card.instanceId === resultId)?.location).toEqual({ ...destination, player: owner });
    const unconfirmed = apply(saved.value, draw(unknown('instance:mixed', ids)));
    expectFailure(unconfirmed, [move({ instanceId: 'instance:mixed', location: hand }, destination, 'banish', 'effect')],
      'card-owner-unknown', '情報不足');
  }
});

it('rejects a retained non-top result and accepts another reference to the top card', () => {
  const state = open([nameA, nameA, nameB]);
  const ids = deckIds(state);
  const [a,b,c] = ids;
  const first = 'instance:top', other = 'instance:unordered';
  const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const;
  let current = state;
  for (const [id, candidates] of [[first, [a]], [other, [b]]] as const) {
    current = apply(current, draw(unknown(id, [...candidates])),
      move({ instanceId: id, location: hand }, deck, 'return', 'effect'));
  }
  for (let i = 0; i < 6; i++) {
    const id: InstanceId = `instance:cycle${i}`;
    current = apply(current, draw(unknown(id, ids)), move({ instanceId: id, location: hand }, deck, 'return', 'effect'), shuffle);
  }
  expect(current.limitedViews).toContain('actual');
  const ordered = apply(current, { kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [first], unordered: [other, c], knownBottom: [] } });
  const saved = decodeGameState(JSON.parse(JSON.stringify(ordered)));
  if (!saved.ok) throw new Error(saved.diagnostic.reason);
  expectFailure(saved.value, [draw({ kind: 'specified', instanceId: other })], 'deck-outcome-invalid');
  for (const id of [first, a] as const) {
    expect(apply(saved.value, draw({ kind: 'specified', instanceId: id })).players.self.remainingDeckCount).toBe(2);
  }
});

it('replays the 200-operation recovery and discard workload within the per-view layout limit', () => {
  const names = Array.from({ length: 35 }, (_, i) => 91000 + Math.floor(i / 3));
  const state = open(names);
  const monster = catalog.cards.find(card => card.konamiId === nameA)!;
  const workload = { ...context, catalog: { ...catalog, cards: [...catalog.cards,
    ...[...new Set(names)].map(konamiId => ({ ...monster, konamiId, name: String(konamiId) }))] } };
  const ids = deckIds(state);
  const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const;
  const grave = { zone: 'graveyard', player: 'self' } as const;
  const operations: RecordedOperation[] = [
    ...Array.from({ length: 15 }, (_, i) => draw(unknown(`instance:draw${i}`, ids))), shuffle,
    move({ instanceId: ids[0], location: hand }, deck, 'return', 'effect'), shuffle,
    move({ instanceId: ids[1], location: hand }, deck, 'return', 'effect'), shuffle,
    ...ids.slice(0, 2).map(instanceId => move({ instanceId, location: deck }, hand, 'addToHand', 'effect')),
    ...ids.slice(2, 20).map(instanceId => move({ instanceId, location: deck }, grave, 'send', 'effect')),
  ];
  for (let i = 0; i < 80; i++) {
    const instanceId = ids[2 + i % 18];
    operations.push(move({ instanceId, location: grave }, hand, 'addToHand', 'effect'),
      move({ instanceId, location: hand }, grave, 'discard', 'cost'));
  }
  expect(operations).toHaveLength(200);
  const started = performance.now();
  let current = state;
  let peak = 0;
  for (const operation of operations) {
    const replay = applyOperations(current, [operation], workload);
    if (!replay.ok) throw new Error(replay.diagnostic.reason);
    current = replay.value;
    peak = Math.max(peak, ...Object.values(current.layouts!).map(entries => entries.length));
  }
  expect(performance.now() - started).toBeLessThan(2000);
  expect(peak).toBeLessThanOrEqual(MAX_IDENTITY_LAYOUTS);
  expect(current.limitedViews).toContain('actual');
  expect(current.players.self.remainingDeckCount).toBe(2);
  expect(current.cards.filter(card => card.location.zone === 'graveyard')).toHaveLength(18);
});

it('assigns A and B only once across two unknown draws and a later observation', () => {
  const state = open([nameA, nameB]);
  const ids = deckIds(state);
  const first = 'instance:first', second = 'instance:second';
  const drawn = apply(state, draw(unknown(first, ids), unknown(second, ids)));
  expect(deckIds(drawn)).toHaveLength(0);
  expect(drawn.players.self.remainingDeckCount).toBe(0);
  expect(presence(drawn)).toEqual({ presence: 'absent' });
  expectFailure(drawn, [{ kind: 'reveal', card: { instanceId: first, location: hand },
    toPlayer: 'opponent' }], 'observation-missing', '情報不足');
  const loaded = decodeGameState(JSON.parse(JSON.stringify(drawn)));
  if (!loaded.ok) throw new Error(loaded.diagnostic.reason);
  const seen = apply(loaded.value, reveal(first, ids[0]));
  expect(seen.cards.find(card => card.instanceId === first)?.identity).toEqual({ kind: 'known', konamiId: nameA });
  expect(seen.cards.find(card => card.instanceId === second)?.identity).toEqual({ kind: 'known', konamiId: nameB });
  expectFailure(drawn, [reveal(first, ids[0]), reveal(second, ids[0])], 'observation-invalid', 'ルール上不可能', 1);
  expectFailure(seen, [draw({ kind: 'specified', instanceId: ids[0] })], 'deck-count-invalid');
  expectFailure(drawn, [draw(unknown('instance:third', ids))], 'deck-count-invalid');
});

it('searches either original instance after a hidden draw and conserves every card', () => {
  const state = open([nameA, nameB]);
  const ids = deckIds(state);
  const before = apply(state, draw(unknown('instance:first', ids)));
  for (const [index, id] of ids.entries()) {
    const search = move({ instanceId: id, location: deck }, hand, 'addToHand', 'effect');
    const after = apply(before, search);
    expect(deckIds(after)).toHaveLength(0);
    expect(after.cards).toHaveLength(7);
    expect(new Set(after.cards.map(card => card.instanceId)).size).toBe(7);
    expect(after.cards.find(card => card.instanceId === id)).toMatchObject({ location: hand,
      identity: { kind: 'known', konamiId: [nameA, nameB][index] } });
    expect(after.cards.find(card => card.instanceId === 'instance:first')?.identity)
      .toEqual({ kind: 'known', konamiId: [nameB, nameA][index] });
    expectFailure(after, [search], 'instance-not-in-origin');
  }
});

it('recruits a named monster from a deck with an unresolved draw', () => {
  const state = open([nameA, nameB]);
  const ids = deckIds(state);
  const drawn = apply(state, draw(unknown('instance:first', ids)));
  const result = apply(drawn, { kind: 'summon', method: 'special',
    card: { instanceId: ids[0], location: deck }, materials: [], to: { zone: 'monster', slot: 0,
      controller: 'self', player: 'self', position: 'attack', face: 'up',
      occurrenceId: createFieldOccurrenceId('node:test', 0, ids[0]) } });
  expect(result.cards.find(card => card.instanceId === ids[0])?.location.zone).toBe('monster');
  expect(result.cards.find(card => card.instanceId === 'instance:first')?.identity)
    .toEqual({ kind: 'known', konamiId: nameB });
  expect(result.players.self.remainingDeckCount).toBe(0);
});

it('keeps three face-down cost cards banished when a pending effect is negated', () => {
  const state = open([nameA, nameB, nameB, nameB]);
  const ids = deckIds(state);
  const source = { instanceId: state.cards[0].instanceId, location: hand };
  const chain = { id: 'chain:test', links: [{ status: 'pending', link: { id: 'link:test',
    chainId: 'chain:test', number: 1, actor: 'self', committedAt: 'node:cost', source, effect: {
      konamiId: filler, effectKey: 'test', printedLabel: null, revision: '1', domain: 'monster',
    } } }] } as const;
  const paid = apply({ ...state, chain }, { kind: 'banishTop', player: 'self', face: 'down',
    results: ['instance:p', 'instance:q', 'instance:r'].map(id => unknown(id as InstanceId, ids)) });
  const after = apply(paid, { kind: 'negateEffect', linkId: 'link:test' });
  expect(after.chain?.links[0].status).toBe('effectNegated');
  expect(after.cards).toEqual(paid.cards);
  expect(after.cards.filter(card => card.location.zone === 'banished' && card.location.face === 'down')).toHaveLength(3);
  expect(deckIds(after)).toHaveLength(1);
  expect(after.players.self.remainingDeckCount).toBe(1);
  expect(presence(after).presence).toBe('undetermined');
});

it('honors known top, unordered middle and bottom in draw order', () => {
  const state = open([nameA, nameB, nameB]);
  const [a, b, c] = deckIds(state);
  const shuffled = apply(state, { kind: 'shuffle', outcome: 'specified', player: 'self',
    order: { knownTop: [b], unordered: [c], knownBottom: [a] } });
  expectFailure(shuffled, [draw({ kind: 'specified', instanceId: a })], 'deck-outcome-invalid');
  const after = apply(shuffled, draw(unknown('instance:top', [a, b, c]),
    { kind: 'specified', instanceId: c }, { kind: 'sampled', instanceId: a }));
  expect(after.cards.find(card => card.instanceId === 'instance:top')?.possibleInstances?.actual).toEqual([b]);
  expect(deckIds(after)).toHaveLength(0);
  const ordered = { knownTop: [a], unordered: [b, c], knownBottom: [] };
  const owner = state.players.self;
  const privateOrder = { ...state, players: { ...state.players, self: { ...owner,
    deckKnowledgeByViewer: { ...owner.deckKnowledgeByViewer, opponent: ordered } } } };
  const drawn = apply(privateOrder, draw({ kind: 'specified', instanceId: a }));
  expect(presence(drawn, nameA, 'opponent')).toEqual({ presence: 'absent' });
});

it('keeps a sampled second shuffle private and reveals a later public move', () => {
  const state = open([nameA, nameB, filler]);
  const [other, a, b] = deckIds(state);
  const drawn = apply(state, draw(unknown('instance:first', [a, b, other])));
  const next = apply(drawn, { kind: 'shuffle', outcome: 'sampled', player: 'self',
    order: { knownTop: [a, other], unordered: [], knownBottom: [] } });
  expect(presence(next, nameB, 'opponent').presence).toBe('undetermined');
  expect(next.cards.find(card => card.instanceId === 'instance:first')?.identity)
    .toEqual({ kind: 'known', konamiId: nameB });
  const second = apply(next, draw({ kind: 'specified', instanceId: a }));
  expect(presence(second).presence).toBe('absent');
  expect(presence(second, nameA, 'opponent').presence).toBe('undetermined');
  const shown = apply(second, move({ instanceId: a, location: hand },
    { zone: 'graveyard', player: 'self' }, 'discard', 'cost'));
  expect(presence(shown, nameA, 'opponent').presence).toBe('absent');
});

it('keeps a known bottom slot out of the top draw even when their identities overlap', () => {
  const state = open([nameA, nameB, filler]);
  const first = apply(state, draw(unknown('instance:first', deckIds(state))));
  const [top, bottom] = deckIds(first);
  const ordered = apply(first, { kind: 'shuffle', outcome: 'specified', player: 'self',
    order: { knownTop: [top], unordered: [], knownBottom: [bottom] } });
  expectFailure(ordered, [draw(unknown('instance:second', [bottom]))], 'deck-outcome-invalid');
  const valid = apply(ordered, draw(unknown('instance:second', [top])));
  expect(deckIds(valid)).toEqual([bottom]);
});

it('preserves unknown and known outcomes when a drawn card returns to the deck', () => {
  const state = open([nameA, nameB]);
  const ids = deckIds(state);
  const first = 'instance:first';
  const drawn = apply(state, draw(unknown(first, ids)));
  const returned = apply(drawn, move({ instanceId: first, location: hand }, deck, 'return', 'effect'));
  const shuffled = apply(returned, { kind: 'shuffle', outcome: 'unknown', player: 'self',
    order: { knownTop: [], knownBottom: [], unordered: deckIds(returned) } });
  const next = apply(shuffled, draw({ kind: 'specified', instanceId: first }));
  expect(next.cards.find(card => card.instanceId === first)?.identity)
    .toEqual({ kind: 'unresolved', candidates: ids });
  const revealed = apply(next, reveal(first, ids[0]));
  expect(presence(revealed).presence).toBe('absent');
  expect(presence(revealed, nameB).presence).toBe('present');
  expect(revealed.cards).toHaveLength(7);
});

it('retains the identity and issued ID of a returned result across another unknown draw', () => {
  const state = open([nameA, nameB, 90004]);
  const [a, b, c] = deckIds(state);
  const r = 'instance:r', s = 'instance:s';
  const returned = apply(state, draw(unknown(r, [b, c])), move({ instanceId: r, location: hand }, deck, 'return', 'effect'));
  const next = apply(returned, draw(unknown(s, [a, b, c])));
  for (const location of [deck, hand]) {
    expect(applyOperations(next, [{ kind: 'reveal', toPlayer: 'self',
      observedInstanceId: a, card: { instanceId: r, location } }], context).ok).toBe(false);
  }
  const again = apply(returned, draw(unknown(s, [r])));
  expectFailure(again, [draw(unknown(r, [a]))], 'result-id-used');
  expect(apply(again, reveal(r, b)).cards.find(card => card.instanceId === s)?.identity)
    .toEqual({ kind: 'known', konamiId: nameB });
});

it('preserves both possible orders after searching A from U C V', () => {
  const state = open([nameA, nameB, 90004]);
  const [a, b, c] = deckIds(state);
  const u = 'instance:u', v = 'instance:v';
  const ordered = apply(state, draw(unknown(u, [a, b]), unknown(v, [a, b])),
    move({ instanceId: u, location: hand }, deck, 'return', 'effect'),
    move({ instanceId: v, location: hand }, deck, 'return', 'effect'),
    { kind: 'shuffle', player: 'self', outcome: 'specified', order: { knownTop: [u,c,v], unordered: [], knownBottom: [] } });
  const searched = apply(ordered, move({ instanceId: a, location: deck }, hand, 'addToHand', 'effect'));
  const loaded = decodeGameState(JSON.parse(JSON.stringify(searched)));
  if (!loaded.ok) throw new Error(loaded.diagnostic.reason);
  for (const order of [[b,c], [c,b]]) {
    expect(deckIds(apply(loaded.value, draw(...order.map(instanceId => ({ kind: 'specified' as const, instanceId })))))).toHaveLength(0);
  }
  expectFailure(searched, [draw({ kind: 'specified', instanceId: a })], 'deck-outcome-invalid');
});

it('gives the opponent the same answer across private openings and face-down deck moves', () => {
  const version = { ...fullDeck, mainTotal: 7, entries: { main: [
    { konamiId: filler, copies: 4 }, { konamiId: nameA, copies: 1 }, { konamiId: nameB, copies: 2 },
  ], side: [], extra: [] } };
  for (const last of [nameA, nameB]) {
    const state = start(version, specify([filler, filler, filler, filler, last].map(konamiId => ({ kind: 'card', konamiId })))).state;
    expect(presence(state, nameA, 'opponent').presence).toBe('undetermined');
    const old = { ...state, cards: state.cards.map(({ possibleInstances, ...card }) => card) };
    expect(presence(old, nameA, 'opponent').presence).toBe('undetermined');
    const hidden = state.cards.find(card => card.location.zone === 'deck')!;
    const next = apply(state, move(hidden, { zone: 'banished', face: 'down', player: 'self' }, 'banish', 'effect'));
    expect(presence(next, nameA, 'opponent').presence).toBe('undetermined');
  }
});

it('matches an exhaustive two-draw oracle for four distinct copies', () => {
  const state = open([nameA, nameB, 90004, 90005]);
  const ids = deckIds(state);
  const names = [nameA, nameB, 90004, 90005];
  const masks = Array.from({ length: 15 }, (_, index) =>
    ids.filter((_, bit) => (index + 1) & (1 << bit)));
  let checked = 0;
  for (const first of masks) {
    const parent = apply(state, draw(unknown('instance:first', first)));
    for (const second of masks) {
      if (first.length === 1 && second.includes(first[0])) continue;
      const pairs = first.flatMap(a => second.filter(b => b !== a).map(b => [a, b]));
      const child = apply(parent, draw(unknown('instance:second', second)));
      for (const [index, id] of ids.entries()) {
        const count = pairs.filter(pair => !pair.includes(id)).length;
        const expected = count === pairs.length ? 'present' : count === 0 ? 'absent' : 'undetermined';
        expect(presence(child, names[index]).presence).toBe(expected);
        if (!count) continue;
        const searched = apply(child, move({ instanceId: id, location: deck }, hand, 'addToHand', 'effect'));
        const remainingPairs = pairs.filter(pair => !pair.includes(id));
        for (const [slot, result] of ['instance:first', 'instance:second'].entries()) {
          const card = searched.cards.find(entry => entry.instanceId === result)!;
          expect(new Set(card.possibleInstances!.actual)).toEqual(new Set(remainingPairs.map(pair => pair[slot])));
        }
      }
      for (const [index, result] of ['instance:first', 'instance:second'].entries()) {
        const slot = child.cards.find(card => card.instanceId === result)!;
        expect(new Set(slot.possibleInstances!.actual)).toEqual(new Set(pairs.map(pair => pair[index])));
      }
      checked++;
    }
  }
  expect(checked).toBe(193);
});

it('keeps ordinary unknown draws compact in a 60-card deck and detects broken saved slots', () => {
  const state = open(Array.from({ length: 55 }, (_, i) => 91000 + i));
  const ids = deckIds(state);
  const drawn = apply(state, draw(unknown('instance:r1', ids), unknown('instance:r2', ids), unknown('instance:r3', ids)));
  for (const view of ['actual', 'self', 'opponent'] as const) expect(drawn.layouts?.[view]).toHaveLength(1);
  expect(drawn.players.self.remainingDeckCount).toBe(52);
  const saved = JSON.parse(JSON.stringify(drawn));
  expect(decodeGameState(saved).ok).toBe(true);
  saved.layouts.actual[0].orders.self.unordered[0] = 60;
  expect(decodeGameState(saved)).toMatchObject({ ok: false, diagnostic: {
    code: 'invalid-identity-layout', path: ['layouts','actual',0,'orders','self'] } });
});

it('keeps a face-down removal private after both players know the deck contents', () => {
  const state = open([nameA, nameB]);
  const [a,b] = deckIds(state);
  const exposed = apply(state, ...state.cards.filter(card => card.location.zone === 'hand').map(card =>
    ({ kind: 'reveal' as const, card, toPlayer: 'opponent' as const })), {
    kind: 'reveal', card: { instanceId: a, location: deck }, observedInstanceId: a, toPlayer: 'opponent' });
  expect(presence(exposed, nameA, 'opponent').presence).toBe('present');
  for (const target of [a,b]) {
    const removed = apply(exposed, move({ instanceId: target, location: deck },
      { zone: 'banished', player: 'self', face: 'down' }, 'banish', 'effect'));
    expect(presence(removed, nameA, 'opponent').presence).toBe('undetermined');
  }
});

it('matches concrete histories through a return, shuffle, search, later draws and alias reveals', () => {
  const state = open([nameA, nameB, 90004]);
  const ids = deckIds(state);
  const [a,b,c] = ids;
  const r = 'instance:restricted', s = 'instance:next';
  const shuffled = apply(state, draw(unknown(r, [b,c])), move({ instanceId: r, location: hand }, deck, 'return', 'effect'),
    { kind: 'shuffle', player: 'self', outcome: 'unknown' }, draw(unknown(s, ids)));
  // 各世界で元の個体を直接動かし、結果 ID との対応を最後まで固定する。
  const worlds = [b,c].flatMap(first => ids.flatMap(top =>
    ids.filter(second => second !== top).map(second => ({
      first, top, deck: [second, ids.find(id => id !== top && id !== second)!],
    }))));
  let checks = 0;
  for (const search of ids) {
    const searched = apply(shuffled, move({ instanceId: search, location: deck }, hand, 'addToHand', 'effect'));
    const feasible = worlds.filter(world => world.deck.includes(search))
      .map(world => ({ ...world, deck: world.deck.filter(id => id !== search) }));
    for (const last of ids) {
      const surviving = feasible.filter(world => world.deck[0] === last);
      const attempt = applyOperations(searched, [draw({ kind: 'specified', instanceId: last })], context);
      expect(attempt.ok, JSON.stringify({search,last})).toBe(!!surviving.length);
      checks++;
      if (!attempt.ok) continue;
      for (const first of ids) {
        for (const top of ids) {
          const observed = applyOperations(attempt.value, [reveal(r, first), reveal(s, top)], context);
          expect(observed.ok, JSON.stringify({search,last,first,top}))
            .toBe(surviving.some(world => world.first === first && world.top === top));
          checks++;
        }
      }
      const returned = apply(attempt.value, move({ instanceId: r, location: hand }, deck, 'return', 'effect'));
      for (const candidate of [a,b,c]) {
        const replay = applyOperations(returned, [draw({ kind: 'specified', instanceId: candidate })], context);
        expect(replay.ok).toBe(surviving.some(world => world.first === candidate));
        checks++;
      }
    }
  }
  expect(checks).toBe(81);
});

it('matches ordered three-card permutations after an ambiguous search and both later draws', () => {
  const state = open([nameA, nameB, 90004]);
  const ids = deckIds(state);
  const u = 'instance:u', v = 'instance:v';
  const returned = apply(state, draw(unknown(u, ids), unknown(v, ids)),
    move({ instanceId: u, location: hand }, deck, 'return', 'effect'),
    move({ instanceId: v, location: hand }, deck, 'return', 'effect'));
  let checks = 0;
  for (const middle of ids) {
    const order = { knownTop: [u, middle, v], unordered: [], knownBottom: [] } as const;
    const ordered = apply(returned, { kind: 'shuffle', outcome: 'specified', player: 'self', order });
    const worlds = ids.filter(id => id !== middle).map(first => ({
      first, cards: [first, middle, ids.find(id => id !== middle && id !== first)!],
    }));
    for (const target of ids) {
      const searched = apply(ordered, move({ instanceId: target, location: deck }, hand, 'addToHand', 'effect'));
      for (const top of ids) {
        for (const last of ids) {
          const possible = worlds.filter(world => {
            const remaining = world.cards.filter(id => id !== target);
            return remaining[0] === top && remaining[1] === last;
          });
          const draws = draw({ kind: 'specified', instanceId: top }, { kind: 'specified', instanceId: last });
          const result = applyOperations(searched, [draws], context);
          expect(result.ok, JSON.stringify({middle,target,top,last})).toBe(!!possible.length);
          checks++;
          if (!result.ok) continue;
          for (const seen of ids) {
            expect(applyOperations(result.value, [reveal(u, seen)], context).ok)
              .toBe(possible.some(world => world.first === seen));
            checks++;
          }
        }
      }
    }
  }
  expect(checks).toBe(135);
});

it('rejects impossible candidate sets, reused result IDs and malformed shuffle inventories atomically', () => {
  const state = open([nameA, nameB]);
  const [a, b] = deckIds(state);
  expectFailure(state, [draw(unknown('instance:one', [a]), unknown('instance:two', [a]))], 'deck-outcome-invalid');
  expectFailure(state, [draw(unknown('instance:one', [a, b]), unknown('instance:one', [a, b]))], 'result-id-used');
  expectFailure(state, [draw(unknown('instance:one', ['instance:missing']))], 'deck-outcome-invalid');
  const order = { knownTop: [], knownBottom: [], unordered: [a, a] };
  expectFailure(state, [{ kind: 'shuffle', outcome: 'unknown', player: 'self', order }], 'shuffle-order-invalid');
  expectFailure(state, [{ kind: 'shuffle', outcome: 'sampled', player: 'self',
    order: { ...order, unordered: [a, b] } }], 'shuffle-order-invalid');
  expectFailure(state, [draw()], 'deck-count-invalid');
  expectFailure(state, [{ kind: 'draw', player: 'opponent', results: [{ kind: 'specified', instanceId: a }] }],
    'deck-size-unknown', '情報不足');
  expect(applyOperations(state, [{ kind: 'negateEffect', linkId: 'link:missing' }], context))
    .toMatchObject({ ok: false, diagnostic: { code: 'pending-link-missing' } });
});

it('draws two fresh opponent hand cards from an unregistered deck and rejects duplicate results', () => {
  const state = open([nameA, nameB]);
  const first = unknown('instance:opponent-first', []);
  const second = unknown('instance:opponent-second', []);
  const operation = { kind: 'draw', player: 'opponent', results: [first, second] } as const;
  const next = apply(state, operation);
  expect(next.players.opponent.remainingDeckCount).toBeNull();
  expect(next.cards.slice(-2).map(card => [card.instanceId, card.owner, card.identity, card.location]))
    .toEqual(['instance:opponent-first', 'instance:opponent-second'].map(id => [id, 'opponent',
      { kind: 'anonymous', attributes: {} }, { zone: 'hand', player: 'opponent' }]));
  expectFailure(next, [operation], 'result-id-used');
  expectFailure(state, [{ ...operation, results: [first, first] }], 'result-id-used');
  expectFailure(state, [{ ...operation, player: 'self' }], 'deck-outcome-invalid');
});

it('keeps a returned card possible in an unknown-size deck after an opponent draw', () => {
  const state = open([nameA, nameB]);
  const returned = state.cards.find(card => card.location.zone === 'hand')!;
  const moved = apply(state, { kind: 'move', card: returned, reason: 'place', cause: 'effect',
    to: { zone: 'deck', player: 'opponent' } });
  const observed = apply(moved, { kind: 'draw', player: 'opponent',
    results: [unknown('instance:opponent-draw', [])] });
  const card = observed.cards.find(card => card.instanceId === 'instance:opponent-draw')!;
  expect(card.location).toEqual({ zone: 'hand', player: 'opponent' });
  expect(card.possibleInstances!.actual).toContain(returned.instanceId);
  expect(card.possibleInstances!.actual).toHaveLength(2);
  expect(queryDeckPresence(observed, filler, catalog, 'opponent', 'self').presence).toBe('undetermined');
  expect(observed.players.opponent.remainingDeckCount).toBeNull();
});
