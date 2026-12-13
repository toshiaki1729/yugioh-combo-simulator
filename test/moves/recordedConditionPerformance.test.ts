import { expect, it } from 'vitest';
import { cpus, platform } from 'node:os';
import { checkActivationConditions, queryDeckPresence, queryResponseEligibility, startOpening,
  type Catalog, type ClauseOutcome, type DeckVersion, type EffectDefinition, type GameState,
  type InstanceId } from '../../src/core';
import { BASELINE_BRANCH_ID, commitBookAction, commitPlayerAction, createRouteBook,
  listWarnedResponsePoints, openBookBranch, type ActionStep } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { fixtureCatalog, makeMediusBook } from './bookMedius';

const names = Array.from({ length: 20 }, (_, index) => 91000 + index);
const response: EffectDefinition = {
  konamiId: 91999, revision: '1', printedLabel: '①', domain: 'monster', effectKey: 'test',
  timing: { phases: ['main1'], opportunity: 'response' }, clauses: [], usage: [], evidenceIds: [],
  conditions: [{ kind: 'any', conditions: [
    { kind: 'present', selector: { zones: ['hand'], side: 'other', konamiIds: [names[0]] },
      minimum: 1 },
    { kind: 'present', selector: { zones: ['deck'], side: 'other', konamiIds: [names[1]] },
      minimum: 2 },
  ] }],
};
const catalog: Catalog = { cards: [...names, response.konamiId].map(konamiId => ({
  konamiId, revision: '1', name: String(konamiId), attributes: { kinds: ['monster'], level: 4 },
  effects: konamiId === response.konamiId ? [response] : [], aliases: [], evidenceIds: [],
})), evidence: [] };

const deck: DeckVersion = { registration: 'full', mainTotal: 60, deckId: 'stress', revision: '1',
  context: { format: 'OCG' }, entries: {
    main: names.map(konamiId => ({ konamiId, copies: 3 })), extra: [], side: [],
  } };

function advance(input: ReturnType<typeof openHistory>, build: (
  state: GameState, resultId: InstanceId) => ClauseOutcome['operations']) {
  const open = input.session.state.window;
  const pass: ActionStep | undefined = open ? () => ({
    lifecycle: { kind: 'pass', window: open }, actor: 'opponent', checked: 'pass', summary: 'pass',
  }) : undefined;
  const procedure: ActionStep = ({ state, nextId }) => ({
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
    clauses: [{ clauseKey: 'action', phase: 'procedure', choices: [], status: 'applied',
      operations: build(state, nextId('instance')) }],
    checked: 'procedure', summary: 'procedure',
  });
  return valueOf(commitBookAction(input, session =>
    commitPlayerAction(session, pass ? [pass, procedure] : [procedure])));
}

function openHistory() {
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'stress',
    hand: names.slice(-5).map(konamiId => ({
      card: { kind: 'card', konamiId }, use: 'available',
    })) }));
  const book = valueOf(createRouteBook(deck, opening, catalog));
  return valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, () => undefined));
}

function draw(candidates: readonly InstanceId[], resultId: InstanceId): ClauseOutcome['operations'] {
  return [{ kind: 'draw', player: 'self', results: [{ kind: 'unknown', candidates, resultId }] }];
}

function history(pool: 'paired' | 'whole deck') {
  let input = openHistory();
  const originals = input.session.opening.remaining.main.map(card => card.instanceId);
  for (let index = 0; index < 20; index++) {
    const pair = originals.slice(index * 2, index * 2 + 2);
    input = advance(input, (state, result) => draw(pool === 'paired' ? pair
      : state.cards.filter(card => card.location.zone === 'deck'
        && card.location.player === 'self').map(card => card.instanceId), result));
    if ((index + 1) % 5 !== 0) continue;
    const original = input.session.opening.hand[Math.floor(index / 5)].card.instanceId;
    const card = input.session.state.cards.find(row => row.instanceId === original)!;
    input = advance(input, () => [{
      kind: 'move', card: { instanceId: card.instanceId, location: card.location },
      to: { zone: 'deck', player: 'self' }, reason: 'place', cause: 'effect',
    }, { kind: 'shuffle', player: 'self', outcome: 'unknown' }]);
  }
  return input;
}

function sample<T>(read: () => T, times = 5) {
  const durations = Array.from({ length: times }, () => {
    const start = performance.now();
    read();
    return performance.now() - start;
  });
  const median = [...durations].sort((left, right) => left - right)[Math.floor(times / 2)];
  return { first: durations[0], median, max: Math.max(...durations), times };
}

it.each(['paired', 'whole deck'] as const)('queries every recorded condition within 50 ms after 20 unnamed draws and four returns (%s)', pool => {
  const { book, ref, session } = history(pool);
  const { state } = session;
  expect(state.players.self.remainingDeckCount).toBe(39);
  const source = state.cards[0];
  let slowestDeckQuery = 0;
  const deckQueries = sample(() => {
    for (const id of names) {
      const start = performance.now();
      queryDeckPresence(state, id, catalog);
      slowestDeckQuery = Math.max(slowestDeckQuery, performance.now() - start);
    }
  });
  const compound = sample(() =>
    checkActivationConditions(state, catalog, response, 'opponent', source, null));
  const reply = sample(() => queryResponseEligibility(state, state.window!, response, catalog,
    { player: 'opponent' }));
  const list = sample(() => valueOf(listWarnedResponsePoints(book, ref, [response.konamiId],
    catalog)));
  console.info(`T89 60 cards / 20 draws / 4 returns / ${pool} (ms)`,
    { deckQueries, slowestDeckQuery, compound, reply, list });
  expect(slowestDeckQuery).toBeLessThan(50);
  expect(compound.max).toBeLessThan(50);
  expect(reply.max).toBeLessThan(50);
});

it('measures the 71-node Medius response list', () => {
  const { book, baselineEditor, children } = makeMediusBook();
  expect(Object.keys(book.nodes)).toHaveLength(71);
  const times = sample(() => {
    for (const ref of [baselineEditor.ref, ...children]) {
      valueOf(listWarnedResponsePoints(book, ref, [12950, 13631, 11708, 8933], fixtureCatalog));
    }
  });
  console.info('T89 Medius (ms)', { ...times, cpu: cpus()[0]?.model, platform: platform(),
    node: process.version });
});
