import { expect, it } from 'vitest';
import { queryResponseEligibility, type InstanceId, type RecordedOperation } from '../../src/core';
import { projectCards } from '../../src/core/state/identityLayouts';
import { projectCandidates } from '../../src/core/state/layoutBounds';
import { getBookRevision, recordBookLanding, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, definition, drive, hand, reference, resolving, select, withEffects } from './draftScene';
import { findCards, scene } from './scene';
import { complete, fromSession, hand as handLocation, main, manual, pay, type Operations } from './selectionScene';

const timing = { opportunity: 'response', phases: ['main1'] } as const;
const sourceId = 'instance:source-draw';
const firstDraw = 'instance:first-draw';
const secondDraw = 'instance:second-draw';

function discard(key: string, konamiIds: number[]) {
  return clause(key, { kind: 'move', cause: 'cost', reason: 'discard',
    selector: { ...hand, konamiIds }, to: 'graveyard' });
}

function returnToDeck(instanceId: InstanceId): Extract<RecordedOperation, { kind: 'move' }> {
  return { kind: 'move', cause: 'effect', reason: 'return', card: { instanceId, location: handLocation }, to: main };
}

function queryAndRecord(editor: BookEditor, effect: ReturnType<typeof definition>, instanceId: InstanceId) {
  const { state, catalog } = editor.session;
  const source = { instanceId, location: handLocation };
  const before = structuredClone(state);
  const answer = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: 'self', source });
  const landed = valueOf(recordBookLanding(editor));
  const revision = valueOf(getBookRevision(landed.book, landed.ref));
  const recorded = revision.landingFacts!.effects.find(row => row.source.instanceId === instanceId);
  expect(state).toEqual(before);
  return { answer, status: recorded?.status };
}

const response = definition([discard('other-card', [90002])], { timing, konamiId: 90006 });

it.each(['unknown', 'revealed', 'specified'] as const)(
  'checks the move restriction on each original of the discard (%s)', mode => {
    const lock = definition([
      clause('return', { kind: 'move', selector: { ...hand, relation: 'effectSource' },
        reason: 'return', cause: 'effect', to: 'deck' }, { phase: 'resolution' }),
      clause('lock', { kind: 'restrict', restriction: { key: 'own-move', action: 'move',
        forbidden: { ...hand, relation: 'effectSource' }, starts: 'application',
        duration: 'endOfTurn' } }, { phase: 'resolution' }),
    ], { timing, konamiId: 90006 });
    const effect = definition([discard('cost', [90006])], { timing, konamiId: 90007 });
    const base = scene([90006, 90007, 90002, 90003, 90004], [90006, 90007]);
    const session = withEffects({ ...base, catalog: { ...base.catalog, evidence: [{ id: 'evidence',
      kind: 'application', context: base.deck.context, isUnconfirmed: true, premises: [],
      derivedFrom: [], sourceRevision: '1', url: 'urn:test:proof' }] } }, lock, effect);
    const [restricted, firstSource, witness] = session.opening.hand.map(row => row.card.instanceId);
    const [free, secondSource] = session.opening.remaining.main.map(row => row.instanceId);
    const opened = complete(fromSession(session), manual(session, [pay]));
    const active = complete(opened, drive(opened.session, {
      request: { kind: 'activation', source: restricted }, answers: [] }).draft);
    const ended = complete(active, drive(active.session, resolving(), question =>
      question.kind === 'operand' ? select(question.candidates.find(row =>
        row.card?.instanceId === restricted)!.id) : undefined).draft);
    for (const actual of [restricted, free]) {
      const ops: Operations[number][] = [returnToDeck(firstSource), {
        kind: 'shuffle', player: 'self', outcome: 'specified', order: { knownTop: [secondSource, actual],
          unordered: [firstSource, actual === restricted ? free : restricted], knownBottom: [] },
      }, { kind: 'draw', player: 'self', results: [
        { kind: 'unknown', resultId: sourceId, candidates: [firstSource, secondSource] },
        mode === 'specified' ? { kind: 'specified', instanceId: actual }
          : { kind: 'unknown', resultId: secondDraw, candidates: [restricted, free] },
      ] }];
      if (mode === 'revealed') ops.push({ kind: 'reveal', card: { instanceId: secondDraw,
        location: handLocation }, observedInstanceId: actual, toPlayer: 'self' });
      const editor = complete(ended, { ...manual(session, ops),
        request: { kind: 'manualProcedure', source: witness } });
      const { answer, status } = queryAndRecord(editor, effect, sourceId);
      const canPay = mode !== 'unknown' && actual === free;
      expect(answer.kind).toBe(canPay ? 'can' : 'undecidable');
      expect(status).toBe(canPay ? 'proven-at-window' : 'unused-in-record');
      const { state, catalog } = editor.session;
      expect(queryResponseEligibility(state, state.window!, reference(effect), catalog,
        { player: 'self' }).kind).toBe(answer.kind);
    }
  });

it('keeps a known opening source and discard eligible after unrelated draw histories compact', () => {
  const effect = definition([discard('cost', [90002])], { timing, konamiId: 90001 });
  const session = withEffects(scene(undefined, [90006, 90008, 90007, 90005, 90004]), effect);
  const [a, b, c, d] = [90006, 90008, 90007, 90005].map(id => findCards(session, id, 'deck')[0].instanceId);
  const ops: Operations[number][] = [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: sourceId, candidates: [a] }] }];
  for (let i = 0; i < 4; i++) {
    const resultId: InstanceId = `instance:cycle${i}`;
    ops.push({ kind: 'draw', player: 'self', results: [
      { kind: 'unknown', resultId, candidates: i === 0 ? [b, c] : [b, c, d] }] });
    if (i < 3) ops.push(returnToDeck(resultId), { kind: 'shuffle', player: 'self', outcome: 'unknown' });
  }
  const editor = complete(fromSession(session), manual(session, ops));
  const { state, catalog } = editor.session;
  expect(state.limitedViews).toContain('self');
  const [sourceIdInHand, , payment] = session.opening.hand.map(row => row.card.instanceId);
  for (const id of [sourceIdInHand, payment]) {
    expect(state.cards.find(card => card.instanceId === id)?.possibleInstances?.self).toEqual([id]);
  }
  const source = { instanceId: sourceIdInHand, location: handLocation };
  const answer = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: 'self', source });
  const draft = drive(editor.session, { request: { kind: 'activation', source: sourceIdInHand },
    answers: [] }, question => question.kind === 'operand'
    ? select(question.candidates.find(row => row.card?.instanceId === payment)!.id) : undefined);
  expect(complete(editor, draft.draft).session.nodes.at(-1)!.historical.judgment.status).toBe('合法');
  expect(answer).toMatchObject({ kind: 'can', facts: { clauses: [
    { operations: [{ card: { instanceId: payment } }] }] } });
  const limited = { ...state, restrictions: [{ id: 'draw-lock', startsAt: 'node:lock', player: 'self',
    source: { instanceId: sourceId, location: handLocation }, definition: { key: 'own', action: 'move',
      starts: 'activation', duration: 'endOfTurn', forbidden: { ...hand, relation: 'effectSource' } } } as const] };
  expect(queryResponseEligibility(limited, limited.window!, reference(effect), catalog,
    { player: 'self', source }).kind).toBe('can');
});

it.each([
  ['instance', false, false], ['cardName', false, false],
  ['instance', true, false], ['cardName', true, false],
  ['instance', false, true], ['cardName', false, true],
  ['instance', true, true], ['cardName', true, true],
] as const)('uses actor-visible evidence for a three-copy %s limit, self-discard=%s, reserved=%s', (scope, paysSource, reservesFirst) => {
  const cost = clause('source-card', { kind: 'move', cause: 'cost', reason: 'discard',
    selector: { ...hand, relation: 'effectSource' }, to: 'graveyard' });
  const effect = { ...response, clauses: paysSource ? [cost] : response.clauses,
    usage: [{ key: 'once', scope, period: 'turn', limit: 1,
    reserveAt: 'activation', consumeOn: 'use' } as const] };
  const base = scene([90006, 90006, 90002, 90002, 90003], [90006], reservesFirst ? [0] : []);
  const session = withEffects({ ...base, catalog: { ...base.catalog, evidence: [{ id: 'evidence',
    kind: 'application', context: base.deck.context, isUnconfirmed: true, premises: [], derivedFrom: [],
    sourceRevision: '1', url: 'urn:test:source' }] } }, effect);
  const [reserved, used, firstCost, secondCost, witness] =
    session.opening.hand.map(row => row.card.instanceId);
  const free = session.opening.remaining.main[0].instanceId;
  const candidates = [reserved, used, free];
  const source = { instanceId: sourceId, location: handLocation } as const;
  function activate(editor: BookEditor, instanceId: InstanceId, payment: InstanceId) {
    const request = { kind: 'activation', source: instanceId } as const;
    const { draft } = drive(editor.session, { request, answers: [] }, question => {
      if (question.kind === 'operand') {
        const id = paysSource ? instanceId : payment;
        return select(question.candidates.find(row => row.card?.instanceId === id)!.id);
      }
    });
    return complete(editor, draft);
  }
  const start = complete(fromSession(session), manual(session, [pay]));
  const active = activate(start, used, firstCost);
  const resolved = complete(active, drive(active.session, resolving()).draft);
  for (const actual of [used, free, reserved]) {
    const from = resolved.session.state.cards.find(row => row.instanceId === used)!.location;
    const procedure = manual(session, [returnToDeck(reserved),
      { ...returnToDeck(used), card: { instanceId: used, location: from } },
      { kind: 'shuffle', player: 'self', outcome: 'specified', order: {
        knownTop: [actual], unordered: candidates.filter(id => id !== actual), knownBottom: [] } },
      { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: sourceId, candidates }] },
    ]);
    const editor = complete(resolved, { ...procedure, request: { kind: 'manualProcedure', source: witness } });
    const { state, catalog } = editor.session;
    const draw = state.cards.find(card => card.instanceId === sourceId)!;
    expect(new Set(draw.possibleInstances!.self)).toEqual(new Set(candidates));
    expect(draw.possibleInstances!.actual).toEqual([actual]);
    const query = (current: typeof state) => queryResponseEligibility(
      current, current.window!, reference(effect), catalog, { player: 'self', source });
    const answer = query(state);
    if (scope === 'instance' && !reservesFirst) {
      const unused = query({ ...state, usages: [] });
      expect(unused.kind).toBe('can');
      const usedRow = state.usages.find(row => row.subject.scope === 'instance')!;
      const usages = candidates.map(instanceId => ({ ...usedRow,
        subject: { ...usedRow.subject, scope: 'instance' as const, instanceId } }));
      expect(query({ ...state, usages })).toMatchObject({
        kind: 'cannot', code: 'usage-limit-reached', missingFacts: [],
      });
      const restrictions = candidates.filter(id => id !== used).map(instanceId => ({
        id: instanceId, startsAt: 'node:restrict', player: 'self', source: { instanceId, location: handLocation },
        definition: { key: 'own', starts: 'activation', duration: 'endOfTurn', action: 'activate',
          forbidden: { ...hand, relation: 'effectSource' } },
      } as const));
      expect(query({ ...state, restrictions })).toMatchObject({
        kind: 'cannot', code: 'response-originals-refused', missingFacts: [],
      });
    }
    if (scope === 'cardName') {
      expect(answer).toMatchObject({ kind: 'cannot', code: 'usage-limit-reached', missingFacts: [] });
      continue;
    }
    expect(answer.kind).toBe('undecidable');
    expect(query({ ...state, limitedViews: ['self'] }).kind).toBe('undecidable');
    expect(queryAndRecord(editor, effect, sourceId).status).not.toBe('proven-at-window');
    if (actual === used && !reservesFirst) {
      expect(answer.missingFacts).toContainEqual(expect.objectContaining({
        code: 'selector-fact-unknown', factKey: 'copyUsage',
      }));
    }
    if (actual === free) {
      const reveal = manual(session, [{ kind: 'reveal', card: source, observedInstanceId: actual, toPlayer: 'self' }]);
      const seen = complete(editor, { ...reveal, request: { kind: 'manualProcedure', source: witness } });
      expect(query(seen.session.state).kind).toBe('can');
      expect(activate(seen, sourceId, secondCost).session.nodes.at(-1)!.historical.judgment.status).toBe('合法');
    }
  }
});

it('checks a source restriction on an unknown, revealed, or specified hand draw', () => {
  const session = withEffects(scene([90006, 90006, 90002, 90002, 90003], [90006]), response);
  const [first, restricted, , , witness] = session.opening.hand.map(row => row.card.instanceId);
  const candidates = [first, restricted, session.opening.remaining.main[0].instanceId];
  for (const actual of candidates) {
    for (const mode of ['unknown', 'revealed', 'specified']) {
      const instanceId = mode === 'specified' ? actual : sourceId;
      const source = { instanceId, location: handLocation };
      const procedure = manual(session, [returnToDeck(first), returnToDeck(restricted),
        { kind: 'shuffle', player: 'self', outcome: 'specified', order: {
          knownTop: [actual], unordered: candidates.filter(id => id !== actual), knownBottom: [] } },
        { kind: 'draw', player: 'self', results: [mode === 'specified' ? { kind: 'specified', instanceId: actual }
          : { kind: 'unknown', resultId: sourceId, candidates }] },
        ...(mode === 'revealed' ? [{ kind: 'reveal', card: source, observedInstanceId: actual, toPlayer: 'self' } as const] : []),
      ]);
      const { state, catalog } = complete(fromSession(session), { ...procedure,
        request: { kind: 'manualProcedure', source: witness } }).session;
      const board = { ...state, restrictions: [{ id: 'own-source', player: 'self', startsAt: 'node:restrict',
        source: { instanceId: restricted, location: handLocation }, definition: { key: 'own', starts: 'activation',
          duration: 'endOfTurn', action: 'activate', forbidden: { ...hand, relation: 'effectSource' } } } as const] };
      const before = structuredClone(board);
      const answer = queryResponseEligibility(board, board.window!, reference(response), catalog, { player: 'self', source });
      if (mode === 'unknown') expect(answer.kind).toBe('undecidable');
      else if (actual === restricted) expect(answer).toMatchObject({ kind: 'cannot', code: 'restriction-violated' });
      else expect(answer.kind).toBe('can');
      expect(board).toEqual(before);
      if (mode === 'revealed') {
        const byResult = { ...board, restrictions: [{ ...board.restrictions[0], source }] };
        const byOriginal = { instanceId: actual, location: handLocation };
        expect(queryResponseEligibility(byResult, board.window!, reference(response), catalog,
          { player: 'self', source: byOriginal })).toMatchObject({ kind: 'cannot', code: 'restriction-violated' });
      }
    }
  }
});

it('requires a common located payment across the possible originals of the hand source', () => {
  const base = scene([90001, 90001, 90002, 90003, 90004], [90006, 90006, 90007, 90005, 90008]);
  const [a1, a2] = findCards(base, 90006, 'deck').map(card => card.instanceId);
  const [b, c, d] = [90007, 90005, 90008].map(id => findCards(base, id, 'deck')[0].instanceId);
  const effect = definition([discard('cost', [90007, 90008])], { timing, konamiId: 90006 });
  const session = withEffects(base, effect);
  const { state, catalog } = complete(fromSession(session), manual(session, [
    { kind: 'shuffle', player: 'self', outcome: 'specified', order: {
      knownTop: [a1, b, c, a2, d], unordered: [], knownBottom: [] } },
    { kind: 'draw', player: 'self', results: [
      { kind: 'unknown', resultId: sourceId, candidates: [a1, a2] },
      { kind: 'unknown', resultId: firstDraw, candidates: [b, c] },
      { kind: 'unknown', resultId: secondDraw, candidates: [c, d] },
    ] },
  ])).session;
  const first = state.layouts!.actual[0];
  const swap = new Map([[a1, a2], [a2, a1], [b, c], [c, d], [d, b]]);
  const second = { ...first, domains: first.domains.map(ids => ids.map(id => swap.get(id) ?? id)) };
  const source = { instanceId: sourceId, location: handLocation } as const;
  for (const actual of [first, second]) {
    for (const self of [[actual], [first, second]]) {
      const board = { ...state, players: { ...state.players }, layouts: { ...state.layouts!, actual: [actual], self } };
      projectCards(board, { actual: actual.domains, self: projectCandidates(self),
        opponent: projectCandidates(board.layouts.opponent) });
      const query = (cards: typeof catalog) => queryResponseEligibility(board, board.window!,
        reference(effect), cards, { player: 'self', source });
      expect(query(catalog).kind).toBe(self.length === 1 ? 'can' : 'undecidable');
      const extra = { ...effect, clauses: [discard('cost', [90007, 90008, 90004])] };
      const paid = query(withEffects(session, extra).catalog);
      expect(paid.kind).toBe('can');
      if (self.length === 2) expect(paid.facts).toMatchObject({ clauses: [{ operations: [
        { card: { instanceId: base.opening.hand[4].card.instanceId } },
      ] }] });
    }
  }
});

it.each([
  ['life-point-payment-invalid', { ...response, clauses: [...response.clauses,
    clause('pay', { kind: 'payLifePoints', amount: 8000 })] }],
  ['effect-timing-invalid', { ...response, timing: { ...timing, opportunity: 'linkResponse' } }],
  ['activation-condition-unmet', { ...response, conditions: [{ kind: 'present', minimum: 1,
    selector: { side: 'actor', zones: ['graveyard'] } }] }],
] as const)('keeps %s for either reservation of an ambiguous explicit source', (code, effect) => {
  for (const reserved of [false, true]) {
    const session = withEffects(scene([90006, 90001, 90002, 90003, 90004], [90006], reserved ? [0] : []), effect);
    const first = session.opening.hand[0].card.instanceId, second = session.opening.remaining.main[0].instanceId;
    for (const candidates of [[first, second], [second, first]]) {
      const editor = complete(fromSession(session), manual(session, [
        { kind: 'payLifePoints', player: 'self', amount: 100 }, returnToDeck(first),
        { kind: 'shuffle', player: 'self', outcome: 'unknown' },
        { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: sourceId, candidates }] },
      ]));
      const { state, catalog } = editor.session;
      const drawn = state.cards.find(card => card.instanceId === sourceId)!;
      expect(new Set(drawn.possibleInstances!.self)).toEqual(new Set(candidates));
      const source = { instanceId: sourceId, location: handLocation } as const;
      const result = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: 'self', source });
      expect(result).toMatchObject({ kind: 'cannot', code, missingFacts: [] });
      expect(queryResponseEligibility({ ...state, limitedViews: ['self'] }, state.window!,
        reference(effect), catalog, { player: 'self', source })).toMatchObject({ kind: 'cannot', code, missingFacts: [] });
    }
  }
});

it.each([false, true])('checks the second fixed discard on every possible board, reserved=%s', reserved => {
  const effect = definition([discard('first', [90006, 90008]), discard('second', [90002])],
    { timing, konamiId: 90007 });
  const session = withEffects(scene([90002, 90007, 90001, 90003, 90004], [90006, 90008, 90002], reserved ? [0] : []), effect);
  const firstC = session.opening.hand[0].card.instanceId;
  const [a, b, secondC] = [90006, 90008, 90002].map(id => findCards(session, id, 'deck')[0].instanceId);
  for (const actual of [secondC, firstC]) {
    const editor = complete(fromSession(session), manual(session, [
      returnToDeck(firstC),
      { kind: 'shuffle', player: 'self', outcome: 'specified',
        order: { knownTop: [b, a, actual], unordered: [actual === firstC ? secondC : firstC], knownBottom: [] } },
      { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: firstDraw, candidates: [a, b] }] },
      { kind: 'banishTop', player: 'self', face: 'down', results: [{ kind: 'unknown', resultId: 'instance:banished', candidates: [a, firstC] }] },
      { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: secondDraw, candidates: [firstC, secondC] }] },
    ]));
    const cards = editor.session.state.cards;
    const firstPayment = cards.find(card => card.instanceId === firstDraw)!.possibleInstances!;
    const secondPayment = cards.find(card => card.instanceId === secondDraw)!.possibleInstances!;
    expect(new Set(firstPayment.self)).toEqual(new Set([a, b]));
    expect(new Set(secondPayment.self)).toEqual(new Set([firstC, secondC]));
    expect(secondPayment.actual).toEqual([actual]);
    const { answer, status } = queryAndRecord(editor, effect, session.opening.hand[1].card.instanceId);
    expect(answer.kind).toBe(reserved ? 'undecidable' : 'can');
    expect(status).toBe(reserved ? 'unused-in-record' : 'proven-at-window');
  }
});

it.each([false, true])('records the response only when the explicit drawn source is free, reserved=%s', reserved => {
  const effect = response;
  const session = withEffects(scene([90006, 90001, 90002, 90003, 90004], [90006], reserved ? [0] : []), effect);
  const first = session.opening.hand[0].card.instanceId, second = session.opening.remaining.main[0].instanceId;
  for (const candidates of [[first, second], [second, first]]) {
    for (const hasRecordedTop of [false, true]) {
      const shuffle: RecordedOperation = hasRecordedTop
        ? { kind: 'shuffle', player: 'self', outcome: 'specified', order: { knownTop: candidates, knownBottom: [], unordered: [] } }
        : { kind: 'shuffle', player: 'self', outcome: 'unknown' };
      const editor = complete(fromSession(session), manual(session, [returnToDeck(first), shuffle,
        { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: sourceId, candidates }] }]));
      const card = editor.session.state.cards.find(card => card.instanceId === sourceId)!;
      expect(new Set(card.possibleInstances!.self)).toEqual(new Set(candidates));
      expect(new Set(card.possibleInstances!.actual)).toEqual(new Set(hasRecordedTop ? [candidates[0]] : candidates));
      const { answer, status } = queryAndRecord(editor, effect, sourceId);
      expect(answer.kind).toBe(reserved ? 'undecidable' : 'can');
      if (reserved) {
        expect(answer.missingFacts).toContainEqual(expect.objectContaining({
          code: 'response-source-reservation-unverified', detail: sourceId, path: ['source'],
          reason: expect.stringContaining(session.getCard(effect.konamiId)!.name),
        }));
        if (hasRecordedTop && candidates[0] === first) expect(status).toBeUndefined();
        else expect(status).toBe('unused-in-record');
      } else expect(status).toBe('proven-at-window');
    }
  }
});
