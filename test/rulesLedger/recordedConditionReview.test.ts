import { expect, it } from 'vitest';
import { applyNode, applyOperations, checkActivationConditions, confirmHiddenSelection, decodeGameState,
  getExpectedUsageTransitions, queryDeckPresence, queryResponseEligibility,
  type RecordedOperation, type Selector } from '../../src/core';
import { unnamedCardsDiagnostic } from '../../src/core/operations/operationMessages';
import { countRecordedMatches } from '../../src/core/state/recordedSelectorCount';
import { commitMoveDraft, listWarnedResponsePoints, openBookBranch } from '../../src/moves';
import { describeRouteDiagnostic } from '../../src/moves/board';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, definition, drive, reference, resolving, select, withEffects } from '../moves/draftScene';
import { inspectAction } from '../moves/chainScene';
import { db } from '../moves/scene';
import { commitManualChoice, complete, draw, drawId, fromSession, grave, hand, main, manual,
  send } from '../moves/selectionScene';
import { directActivation, fieldMonster, fieldSpellTrap, prepareCard } from './activationAuditScene';
import { namedSearchScene, runActivation } from './activationApplicabilityScene';
import { replayAction, scene } from './basicAuditScene';

const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const;
const returnToDeck = (instanceId: Parameters<typeof send>[0]) => ({
  kind: 'move', reason: 'return', cause: 'effect', card: { instanceId, location: hand }, to: main,
} as const);
const searchDeck = (instanceId: Parameters<typeof send>[0]) => ({
  kind: 'move', reason: 'addToHand', cause: 'effect', card: { instanceId, location: main }, to: hand,
} as const);
const roundTrip = (state: ReturnType<typeof scene>['state']) =>
  valueOf(decodeGameState(JSON.parse(JSON.stringify(state))));

it('accepts both proven IDs for a restriction source and refuses another card with its occurrence', () => {
  const effect = definition([clause('lock', { kind: 'restrict', restriction: {
    key: 'lock', starts: 'application', duration: 'endOfTurn', action: 'summon',
    forbidden: { side: 'actor', zones: ['hand'] },
  } }, { phase: 'resolution' })], { konamiId: 90006,
    timing: { opportunity: 'response', phases: ['main1'] } });
  const start = withEffects(scene(undefined, [90006, 90008]), effect);
  const [original] = start.opening.remaining.main.map(card => card.instanceId);
  const other = start.state.cards.find(card => card.location.zone === 'hand'
    && card.identity.kind === 'known' && card.identity.konamiId === 90001)!;
  const location = fieldMonster(0);
  const summoned = complete(fromSession(start), manual(start, [{
    kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [original] }],
  }, { kind: 'summon', card: { instanceId: drawId, location: hand }, to: location,
    method: 'special', materials: [] }, { kind: 'summon', card: other, to: fieldMonster(1),
    method: 'special', materials: [] }]));
  const active = complete(summoned, drive(summoned.session, {
    request: { kind: 'activation', source: drawId }, answers: [],
  }).draft);
  const revealed = roundTrip(valueOf(applyOperations(active.session.state, [{
    kind: 'reveal', card: { instanceId: original, location }, toPlayer: 'opponent',
  }], { evaluator: '7', catalog: start.catalog, nodeId: 'node:reveal-lock-source' })));
  const pending = { ...active.session, state: revealed };
  const resolved = commitMoveDraft(pending, drive(pending, resolving()).draft);
  if (resolved.kind !== 'complete') throw new Error(resolved.kind);
  const pass = resolved.session.nodes[pending.nodes.length].executable;
  const ready = valueOf(applyNode(revealed, pass, start.catalog));
  const resolution = resolved.session.nodes[pending.nodes.length + 1].executable;
  const submitSource = (instanceId: typeof original, board = ready) => applyNode(board, { ...resolution,
    clauses: resolution.clauses.map(row => ({ ...row, operations: row.operations.map(op =>
      op.kind === 'applyRestriction' ? { ...op, restriction: { ...op.restriction,
        source: { instanceId, location } } } : op) })) }, start.catalog);
  expect(replayAction(pending, resolved.session).restrictions).toHaveLength(1);
  for (const source of [drawId, original] as const) {
    expect(valueOf(submitSource(source)).restrictions).toMatchObject([
      { source: { instanceId: original, location } },
    ]);
  }
  const before = structuredClone(ready);
  expect(submitSource(other.instanceId)).toMatchObject({ ok: false,
    diagnostic: { code: 'restriction-record-invalid' } });
  expect(ready).toEqual(before);
  const departed = valueOf(applyOperations(ready, [{ kind: 'move', reason: 'send',
    cause: 'effect', card: { instanceId: original, location }, to: grave,
  }], { evaluator: '7', catalog: start.catalog, nodeId: 'node:source-left' }));
  expect(valueOf(submitSource(original, departed)).restrictions).toMatchObject([
    { source: { instanceId: original, location } },
  ]);
  expect(submitSource(other.instanceId, departed)).toMatchObject({ ok: false,
    diagnostic: { code: 'restriction-record-invalid' } });
});

it.each(['result ID', 'original ID'] as const)(
  'skips the pending payment when the same occurrence is negated by its %s', reference => {
    const effect = definition([
      clause('payment', { kind: 'payLifePoints', payer: 'actor', amount: 300 },
        { phase: 'resolution' }),
    ], { konamiId: 90006, timing: { opportunity: 'response', phases: ['main1'] },
      requiresSourceCleanup: true, usage: [{ key: 'once', scope: 'occurrence', period: 'turn',
        reserveAt: 'activation', consumeOn: 'successfulActivation', limit: 1 }] });
    const start = withEffects(scene(undefined, [90006, 90008]), effect);
    const [original] = start.opening.remaining.main.map(card => card.instanceId);
    const location = fieldMonster(0);
    const summoned = complete(fromSession(start), manual(start, [{
      kind: 'draw', player: 'self',
      results: [{ kind: 'unknown', resultId: drawId, candidates: [original] }],
    }, { kind: 'summon', card: { instanceId: drawId, location: hand }, to: location,
      method: 'special', materials: [] }]));
    const active = complete(summoned, drive(summoned.session, {
      request: { kind: 'activation', source: drawId }, answers: [],
    }).draft);
    expect(active.session.state.chain?.links[0].link.source.instanceId).toBe(drawId);
    const context = { evaluator: '7', catalog: start.catalog, nodeId: 'node:reveal-and-negate' } as const;
    const revealed = valueOf(applyOperations(active.session.state, [{
      kind: 'reveal', card: { instanceId: original, location }, toPlayer: 'opponent',
    }], context));
    const chain = revealed.chain!;
    const [entry] = chain.links;
    if (entry.status !== 'pending') throw new Error(entry.status);
    const disposal = roundTrip({ ...revealed, window: null,
      history: [...revealed.history ?? [], { nodeId: 'node:negating-link', usageTransitions: [] }],
      chain: { ...chain, links: [{ ...entry,
        status: 'activationNegated', disposalNode: 'node:negating-link',
      }] } });
    const beforeRefusal = structuredClone(disposal);
    expect(applyOperations(disposal, [{ kind: 'move', reason: 'destroy', cause: 'effect',
      card: { instanceId: original, location }, to: grave }], context)).toMatchObject({
      ok: false, diagnostic: { code: 'negated-card-disposal' },
    });
    expect(disposal).toEqual(beforeRefusal);
    const occurrence = { instanceId: reference === 'result ID' ? drawId : original,
      occurrenceId: location.occurrenceId };
    const negate = { kind: 'negateInstance', occurrence, duration: 'endOfTurn' } as const;
    expect(applyOperations(revealed, [{ ...negate, occurrence: { ...occurrence,
      occurrenceId: 'occurrence:old' } }], context)).toMatchObject({
      ok: false, diagnostic: { code: 'negation-source-missing' },
    });
    const state = roundTrip(valueOf(applyOperations(revealed, [negate], context)));
    expect(state.negatedEffects).toMatchObject([{ occurrence: {
      instanceId: original, occurrenceId: location.occurrenceId,
    } }]);
    const pending = { ...active.session, state };
    const resolved = commitMoveDraft(pending, drive(pending, resolving()).draft);
    if (resolved.kind !== 'complete') throw new Error(resolved.kind);
    expect(resolved.session.state.players.self.lifePoints).toBe(8000);
    expect(resolved.session.state.cards.find(card => card.instanceId === original)?.location)
      .toEqual(grave);
    expect(resolved.session.state.usages).toMatchObject([{ consumed: 1, reservations: [],
      subject: { occurrence: { occurrenceId: location.occurrenceId } } }]);
    expect(replayAction(pending, resolved.session)).toEqual(resolved.session.state);
    const resolution = resolved.session.nodes.slice(pending.nodes.length)
      .find(row => row.executable.lifecycle.kind === 'resolve');
    expect(resolution?.executable.clauses).toMatchObject([
      { status: 'skipped', code: 'instance-effects-negated' },
    ]);
    const control = { ...active.session, state: revealed };
    const ordinary = commitMoveDraft(control, drive(control, resolving()).draft);
    if (ordinary.kind !== 'complete') throw new Error(ordinary.kind);
    expect(ordinary.session.state.players.self.lifePoints).toBe(7700);
    expect(ordinary.session.state.cards.find(card => card.instanceId === original)?.location)
      .toEqual(grave);
  });

it('validates the proved occurrence and stores canonical negation and material references', () => {
  const start = scene(undefined, [90006, 90008]);
  const [original] = start.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(start), manual(start, [{
    kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [original] }],
  }, { kind: 'reveal', card: { instanceId: original, location: hand }, toPlayer: 'opponent' },
  { kind: 'summon', card: { instanceId: original, location: hand }, to: fieldMonster(0),
    method: 'special', materials: [] }]));
  const hostCard = drawn.session.state.cards.find(card => card.identity.kind === 'known'
    && card.identity.konamiId === 90103)!;
  const hostLocation = fieldMonster(1);
  const hostAlias = 'instance:overlay-alias';
  const state = roundTrip({ ...drawn.session.state, cards: drawn.session.state.cards.map(card =>
    card === hostCard ? { ...card, location: hostLocation, recordedAliases: [hostAlias] } : card) });
  const material = state.cards.find(card => card.instanceId === original)!;
  expect(material.recordedAliases).toContain(drawId);
  if (material.location.zone !== 'monster') throw new Error(material.location.zone);
  const occurrence = { instanceId: drawId, occurrenceId: material.location.occurrenceId } as const;
  const host = { instanceId: hostAlias, occurrenceId: hostLocation.occurrenceId } as const;
  const negate = { kind: 'negateInstance', occurrence, duration: 'endOfTurn',
    resetsWhenFaceDown: true } as const;
  const attach = { kind: 'attach', card: { instanceId: original, location: material.location },
    host } as const;
  const detach = { kind: 'detach', material: drawId, host, to: grave } as const;
  const context = { catalog: start.catalog, evaluator: '7', nodeId: 'node:alias-operations' } as const;
  const negated = valueOf(applyOperations(state, [negate], context));
  expect(negated.negatedEffects).toMatchObject([{ occurrence: { ...occurrence,
    instanceId: original } }]);
  const attached = valueOf(applyOperations(negated, [attach], context));
  expect(attached.cards.find(card => card.instanceId === original)?.location).toEqual({
    zone: 'material', host: { ...host, instanceId: hostCard.instanceId },
  });
  expect(valueOf(applyOperations(roundTrip(attached), [detach], context))
    .cards.find(card => card.instanceId === original)?.location).toEqual(grave);

  const prepared = { ...drawn.session, state };
  const canonicalHost = { ...host, instanceId: hostCard.instanceId };
  const operations = [{ ...attach, host: canonicalHost },
    { ...detach, material: original, host: canonicalHost }];
  const result = commitMoveDraft(prepared, manual(prepared, operations));
  if (result.kind !== 'complete') throw new Error(result.kind);
  expect(replayAction(prepared, result.session).cards
    .find(card => card.instanceId === original)?.location).toEqual(grave);
  const active = result.session.nodes.at(-1)!;
  const aliased = { ...result.session, nodes: [...result.session.nodes.slice(0, -1), {
    ...active, executable: { ...active.executable, clauses: active.executable.clauses.map(clause =>
      ({ ...clause, operations: [negate, attach, detach] })) },
  }] };
  expect(replayAction(prepared, aliased)).toEqual({ ...result.session.state,
    departedNegatedOccurrences: [occurrence.occurrenceId] });
  const snapshot = structuredClone(state);
  expect(applyOperations(state, [{ ...negate, occurrence: { ...occurrence,
    occurrenceId: 'occurrence:old' } }], context)).toMatchObject({
    ok: false, diagnostic: { code: 'negation-source-missing' },
  });
  expect(applyOperations(state, [{ ...attach, host: { ...host, occurrenceId: 'occurrence:old' } }],
    context)).toMatchObject({ ok: false, diagnostic: { code: 'material-host-invalid' } });
  expect(applyOperations(attached, [{ ...detach, host: { ...host, occurrenceId: 'occurrence:old' } }],
    context)).toMatchObject({ ok: false, diagnostic: { code: 'material-not-attached' } });
  expect(state).toEqual(snapshot);
});

it('names each unresolved draw when two live results can refer to the revealed original', () => {
  const start = scene(undefined, [90006, 90008]);
  const candidates = start.opening.remaining.main.map(card => card.instanceId);
  const [original] = candidates;
  const ids = [drawId, 'instance:other-draw'] as const;
  const drawn = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'self',
    results: ids.map(resultId => ({ kind: 'unknown' as const, resultId, candidates })),
  }]));
  const reveal = (instanceId: typeof original, location: typeof hand | typeof grave,
    observedInstanceId = original) => ({
    kind: 'reveal', card: { instanceId, location }, observedInstanceId,
    toPlayer: 'opponent',
  } as const);
  const context = { evaluator: '7', catalog: start.catalog, nodeId: 'node:reveal-draw' } as const;
  const unique = valueOf(applyOperations(drawn.session.state, [reveal(drawId, hand)], context));
  expect(applyOperations(unique, [reveal(ids[1], hand)], context)).toMatchObject({
    ok: false, diagnostic: { code: 'observation-invalid' },
  });

  const sent = complete(drawn, manual(drawn.session, [{ kind: 'reveal', toPlayer: 'opponent',
    card: { instanceId: original, location: hand },
  }, { kind: 'move', reason: 'send', cause: 'effect',
    card: { instanceId: original, location: hand }, to: grave }]));
  const state = roundTrip(sent.session.state);
  const snapshot = structuredClone(state);
  const banish = (instanceId: typeof original) => ({
    kind: 'move', reason: 'banish', cause: 'effect', card: { instanceId, location: grave },
    to: { zone: 'banished', face: 'up', player: 'self' },
  } as const);
  const named = complete(sent, manual(sent.session, [reveal(original, grave), banish(original)]));
  const [pass, { executable }] = named.session.nodes.slice(sent.session.nodes.length);
  const ready = valueOf(applyNode(state, pass.executable, start.catalog));
  const readySnapshot = structuredClone(ready);
  for (const [index, id] of ids.entries()) {
    const diagnostic = { code: 'unnamed-cards', unnamedCardIds: [id],
      reason: expect.stringContaining(`1 回目のドローの ${index + 1} 枚目`) };
    const cases = [
      { op: reveal(id, grave), status: '情報不足', diagnostic },
      { op: banish(id), status: '情報不足', diagnostic },
      { op: reveal(id, grave, candidates[1]), status: 'ルール上不可能',
        diagnostic: { code: 'observation-invalid' } },
      { op: reveal(id, hand), status: 'ルール上不可能',
        diagnostic: { code: 'observation-invalid' } },
    ];
    for (const { op, status, diagnostic } of cases) {
      expect(applyOperations(state, [op], context)).toMatchObject({
        ok: false, status, diagnostic,
      });
      expect(commitMoveDraft(sent.session, manual(sent.session, [op])))
        .toMatchObject({ kind: 'refusal', diagnostic: { status, ...diagnostic } });
      expect(applyNode(ready, { ...executable, clauses: executable.clauses.map(clause =>
        ({ ...clause, operations: [op] })) }, start.catalog)).toMatchObject({
        ok: false, status, diagnostic,
      });
    }
    expect(confirmHiddenSelection(state, [hand], [id], start.catalog, 'self', '7')).toMatchObject({
      ok: false, diagnostic,
    });
  }
  expect(state).toEqual(snapshot);
  expect(ready).toEqual(readySnapshot);
  expect(replayAction(sent.session, named.session)).toEqual(named.session.state);
});

it('shares the removal bound between a live alias and a retired result', () => {
  const start = scene(undefined, [90006, 90006, 90008]);
  const [first, second, other] = start.opening.remaining.main.map(card => card.instanceId);
  const live = 'instance:live-draw';
  const returned = complete(fromSession(start), manual(start, [{
    kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [first] }],
  }, returnToDeck(drawId)]));
  const drawn = complete(returned, manual(returned.session, [{
    kind: 'draw', player: 'self', results: [
      { kind: 'specified', instanceId: second },
      ...([live, 'instance:another-live-draw'] as const).map(resultId =>
        ({ kind: 'unknown' as const, resultId, candidates: [first, other] })),
    ],
  }, { kind: 'reveal', toPlayer: 'opponent', card: { instanceId: first, location: hand } }]));
  const state = roundTrip(replayAction(returned.session, drawn.session));
  expect(state.cards.filter(card => card.recordedAliases?.includes(live)).map(card => card.identity))
    .toEqual(expect.arrayContaining([
      { kind: 'known', konamiId: 90006 }, { kind: 'known', konamiId: 90008 },
    ]));
  const selector = { zones: ['hand'], side: 'actor', konamiIds: [90006] } as const;
  const count = (minimum: number) => countRecordedMatches(state, start.catalog, selector, minimum,
    { actor: 'self', evaluator: '7', excluded: [drawId, live] });
  expect(count(1)).toEqual({ kind: 'enough' });
  expect(count(2)).toMatchObject({ kind: 'unknown',
    diagnostic: { unnamedCardIds: expect.arrayContaining([drawId, live]) } });
});

it('refuses disjoint observed draw candidates before reporting identity uncertainty', () => {
  const start = scene(undefined, [90006, 90008, 90005]);
  const [first, second, third] = start.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(start), manual(start, [searchDeck(first), {
    kind: 'draw', player: 'self',
    results: ([drawId, 'instance:other-draw'] as const).map(resultId =>
      ({ kind: 'unknown' as const, resultId, candidates: [second, third] })),
  }, { kind: 'reveal', toPlayer: 'opponent', card: { instanceId: second, location: hand } }]));
  const reveal = (instanceId: typeof first, observedInstanceId: typeof first) => ({
    kind: 'reveal', toPlayer: 'opponent', card: { instanceId, location: hand }, observedInstanceId,
  } as const);
  const state = roundTrip(drawn.session.state);
  expect(state.cards.filter(card => card.recordedAliases?.includes(drawId))).toHaveLength(2);
  const named = complete(drawn, manual(drawn.session, [reveal(first, first)]));
  const [pass, row] = named.session.nodes.slice(drawn.session.nodes.length);
  const ready = valueOf(applyNode(state, pass.executable, start.catalog));
  const snapshot = structuredClone(ready);
  for (const [op, code, status] of [
    [reveal(first, drawId), 'observation-invalid', 'ルール上不可能'],
    [reveal(second, drawId), 'unnamed-cards', '情報不足'],
  ] as const) {
    const diagnostic = { code, ...(code === 'unnamed-cards' && { unnamedCardIds: [drawId] }) };
    expect(commitMoveDraft(drawn.session, manual(drawn.session, [op])))
      .toMatchObject({ kind: 'refusal', diagnostic: { ...diagnostic, status } });
    expect(applyNode(ready, { ...row.executable, clauses: row.executable.clauses.map(clause =>
      ({ ...clause, operations: [op] })) }, start.catalog))
      .toMatchObject({ ok: false, status, diagnostic });
  }
  expect(ready).toEqual(snapshot);
  expect(replayAction(drawn.session, named.session)).toEqual(named.session.state);
});

it.each([false, true])('counts retired exclusions by distinct originals (same card: %s)', same => {
  const start = scene(undefined, [90006, 90006]);
  const [first, second] = start.opening.remaining.main.map(card => card.instanceId);
  const ids = [drawId, 'instance:later-draw'] as const;
  const firstDraw = complete(fromSession(start), manual(start, [{
    kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: ids[0], candidates: [first] }],
  }, returnToDeck(ids[0])]));
  const returned = complete(firstDraw, manual(firstDraw.session, [{
    kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: ids[1], candidates: [same ? first : second] }],
  }, returnToDeck(ids[1])]));
  const state = roundTrip(replayAction(firstDraw.session, returned.session));
  const query = (excluded: readonly (typeof first)[]) =>
    queryDeckPresence(state, 90006, start.catalog, 'self', 'self', '7', excluded);
  for (const id of ids) expect(query([id])).toEqual({ presence: 'present' });
  expect(query(ids)).toMatchObject(same ? { presence: 'present' } : {
    presence: 'undetermined', diagnostic: { unnamedCardIds: expect.arrayContaining([...ids]) },
  });
});

it.each([
  ['usage', 'keep'], ['usage', 'return'], ['usage', 'shuffle'],
  ['restriction', 'keep'], ['restriction', 'return'], ['restriction', 'shuffle'],
] as const)('keeps per-card %s when the drawn card is handled by %s', (rule, move) => {
    const perCard = { key: 'once-per-card', scope: 'instance', limit: 1, period: 'turn',
      reserveAt: 'activation', consumeOn: 'use' } as const;
    const effect = definition(rule === 'usage' ? [] : [clause('lock', {
      kind: 'restrict', restriction: { key: 'own-activation', action: 'activate',
        starts: 'application', duration: 'endOfTurn',
        forbidden: { zones: ['hand'], side: 'actor', relation: 'effectSource' } },
    }, { phase: 'resolution' })], { konamiId: 90006,
      timing: { opportunity: 'response', phases: ['main1'] },
      usage: rule === 'usage' ? [perCard] : [] });
    const start = withEffects(scene(undefined, [90006, 90006]), effect);
    const [first, second] = start.opening.remaining.main.map(card => card.instanceId);
    const request = (id: typeof first) => ({ request: { kind: 'activation', source: id } as const,
      answers: [] });
    const drawn = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'self',
      results: [{ kind: 'unknown', resultId: drawId, candidates: [first] }],
    }]));
    const used = complete(drawn, drive(drawn.session, request(drawId)).draft);
    const resolved = complete(used, drive(used.session, resolving()).draft);
    const retired = move !== 'keep';
    const returned = retired ? complete(resolved, manual(resolved.session,
      [returnToDeck(drawId), ...(move === 'shuffle' ? [shuffle] : [])])) : resolved;
    const redrawn = retired ? complete(returned, manual(returned.session, [draw(start, first)]))
      : returned;
    const source = retired ? first : drawId;
    const state = roundTrip(redrawn.session.state);
    const snapshot = structuredClone(state);
    const { draft, read } = inspectAction(redrawn.session, request(source).request);
    if (!retired && rule === 'restriction') {
      expect(read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'restriction-violated' } });
    }
    const composed = commitMoveDraft(redrawn.session, draft);
    const activation = directActivation(state, source, effect);
    if (activation.lifecycle.kind !== 'activate') throw new Error('Expected activation');
    const { link } = activation.lifecycle;
    const usageTransitions = rule === 'usage' ? getExpectedUsageTransitions(state, activation,
      link.effect, perCard, true, link.source, link)! : [];
    const direct = applyNode(state, { ...activation, usageTransitions }, start.catalog);
    expect(state).toEqual(snapshot);
    const reason = retired ? { status: '情報不足', code: 'unnamed-cards',
      unnamedCardIds: [drawId], reason: expect.stringContaining('1 回目のドロー') }
      : { status: '条件を満たさない',
        code: rule === 'usage' ? 'usage-limit-reached' : 'restriction-violated' };
    expect(composed).toMatchObject({ kind: 'refusal', diagnostic: reason });
    expect(direct).toMatchObject({ status: reason.status, diagnostic: { code: reason.code,
      ...(retired && { unnamedCardIds: [drawId], reason: expect.stringContaining('1 回目のドロー') }),
    } });
    const answer = queryResponseEligibility(state, state.window!, reference(effect), start.catalog,
      { player: 'self', source: { instanceId: source, location: hand } });
    expect(answer.kind).toBe(retired ? 'undecidable' : 'cannot');
    if (retired) expect(answer.reason).toContain('1 回目のドロー');
    if (rule === 'restriction' && retired) {
      expect(state.restrictions).toHaveLength(1);
      const retiredSource = { instanceId: drawId, location: hand } as const;
      const diagnostic = { code: 'unnamed-cards', unnamedCardIds: [drawId],
        reason: expect.stringContaining('1 回目のドロー') };
      expect(queryResponseEligibility(state, state.window!, reference(effect), start.catalog,
        { player: 'self', source: retiredSource })).toMatchObject({
        kind: 'undecidable', code: 'unnamed-cards', reason: diagnostic.reason,
        missingFacts: expect.arrayContaining([expect.objectContaining(diagnostic)]),
      });
      expect(applyNode(state, { ...activation, lifecycle: { ...activation.lifecycle,
        link: { ...link, source: retiredSource } } }, start.catalog))
        .toMatchObject({ ok: false, status: '情報不足', diagnostic });
      expect(state).toEqual(snapshot);
    }
    const control = complete(returned, manual(returned.session, [draw(start, second)]));
    const allowed = complete(control, drive(control.session, request(second)).draft);
    expect(replayAction(control.session, allowed.session).chain?.links.at(-1)?.link.source.instanceId)
      .toBe(second);
  });

it('retires a proven result on return and keeps unrelated named copies selectable', () => {
  const start = scene(undefined, [90006, 90008]);
  const [first, second] = start.opening.remaining.main.map(card => card.instanceId);
  const redrew = 'instance:redrew';
  const drawn = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [first] }],
  }, returnToDeck(drawId), { kind: 'draw', player: 'self', results: [{
    kind: 'unknown', resultId: redrew, candidates: [first, second],
  }] }, returnToDeck(redrew)]));
  expect(queryDeckPresence(drawn.session.state, 90008, start.catalog, 'self', 'self', '7', [drawId]))
    .toEqual({ presence: 'present' });
  const searched = complete(drawn, manual(drawn.session, [searchDeck(second)]));
  const state = roundTrip(searched.session.state);
  expect(state.retiredDeckResults).toEqual([drawId, redrew]);
  expect(confirmHiddenSelection(state, [main], [drawId], start.catalog, 'self'))
    .toMatchObject({ ok: false, status: '情報不足', diagnostic: { unnamedCardIds: [drawId] } });
  expect(queryDeckPresence(state, 90006, start.catalog, 'self', 'self', '7', [drawId]))
    .toMatchObject({ presence: 'undetermined', diagnostic: { unnamedCardIds: [drawId] } });
  expect(commitManualChoice(searched, {
    kind: 'cards', choiceKey: 'pick', cards: [drawId], fromDeck: ['self'],
  }, [send(drawId)])).toMatchObject({ ok: false, diagnostic: { unnamedCardIds: [drawId] } });
  const sent = valueOf(commitManualChoice(searched, {
    kind: 'cards', choiceKey: 'pick', cards: [first], fromDeck: ['self'],
  }, [send(first)]));
  expect(replayAction({ ...searched.session, state }, sent.session).cards
    .find(card => card.instanceId === first)).toMatchObject({
    identity: { konamiId: 90006 }, location: grave,
  });
});

it('records the use of an effect that returns its own unnamed source on resolution', () => {
  const effect = definition([clause('return', { kind: 'move', to: 'deck', reason: 'return',
    cause: 'effect', selector: { zones: ['hand'], side: 'actor', relation: 'effectSource' },
  }, { phase: 'resolution' })], { konamiId: 90006,
    timing: { opportunity: 'response', phases: ['main1'] }, usage: [{
      key: 'once', scope: 'instance', period: 'turn', reserveAt: 'activation',
      consumeOn: 'application', limit: 1,
    }] });
  const start = withEffects(scene(undefined, [90006, 90008]), effect);
  const [original] = start.opening.remaining.main;
  const drawn = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [original.instanceId] }],
  }]));
  const activation = drive(drawn.session, { request: { kind: 'activation', source: drawId },
    answers: [] }).draft;
  const active = complete(drawn, activation);
  const resolved = complete(active, drive(active.session, resolving()).draft);
  const state = replayAction(active.session, resolved.session);
  expect(state.retiredDeckResults).toEqual([drawId]);
  expect(state.usages).toMatchObject([{ consumed: 1, reservations: [],
    subject: { instanceId: drawId } }]);
  expect(queryDeckPresence(state, 90006, start.catalog)).toEqual({ presence: 'present' });
});

it('keeps a definite match when one retired draw cannot account for two known copies', () => {
  const start = scene(undefined, [90006, 90006]);
  const [first, second] = start.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(start), manual(start, [draw(start), returnToDeck(drawId), shuffle]));
  const returned = complete(drawn, manual(drawn.session,
    [searchDeck(first), returnToDeck(first), shuffle]));
  const replayed = replayAction(drawn.session, returned.session);
  expect(replayed).toEqual(returned.session.state);
  for (const state of [replayed, roundTrip(replayed)]) {
    const deck = state.cards.filter(card => card.location.zone === 'deck');
    expect(deck).toHaveLength(2);
    deck.forEach(card => expect(card).toMatchObject({
      identity: { kind: 'known', konamiId: 90006 },
    }));
    expect(state.retiredDeckResults).toEqual([drawId]);
    expect(deck.some(card => card.instanceId === drawId || card.recordedAliases?.includes(drawId)))
      .toBe(false);
    expect(queryDeckPresence(state, 90006, start.catalog, 'self', 'self', '7', [drawId]))
      .toEqual({ presence: 'present' });
    expect(queryDeckPresence(state, 90006, start.catalog, 'self', 'self', '7', [first, second]))
      .toMatchObject({ presence: 'absent' });
  }
});

it('retires even a single-candidate draw result after it is shuffled back', () => {
  const start = scene(undefined, [90006, 90008]);
  const [first, second] = start.opening.remaining.main.map(card => card.instanceId);
  const otherDraw = 'instance:later-draw';
  const drawCards = (resultId: typeof drawId | typeof otherDraw, candidates: typeof first[]) =>
    ({ kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates }] } as const);
  const returned = complete(fromSession(start), manual(start, [
    { kind: 'shuffle', player: 'self', outcome: 'specified',
      order: { knownTop: [first], unordered: [second], knownBottom: [] } },
    drawCards(drawId, [first]), returnToDeck(drawId), shuffle,
    drawCards(otherDraw, [first, second]), returnToDeck(otherDraw), shuffle,
  ]));
  expect(returned.session.state.retiredDeckResults).toEqual([drawId, otherDraw]);
  const searched = complete(returned, manual(returned.session, [searchDeck(second)]));
  const state = roundTrip(replayAction(returned.session, searched.session));
  expect(queryDeckPresence(state, 90006, start.catalog)).toEqual({ presence: 'present' });
  expect(queryDeckPresence(state, 90006, start.catalog, 'self', 'self', '7', [drawId]))
    .toMatchObject({ presence: 'undetermined', diagnostic: { unnamedCardIds: [drawId] } });
  expect(queryDeckPresence(state, 90006, start.catalog, 'self', 'self', '7', [first]))
    .toEqual({ presence: 'absent' });
  expect(commitMoveDraft(searched.session, manual(searched.session, [send(drawId)])))
    .toMatchObject({ kind: 'refusal', diagnostic: {
      status: '情報不足', unnamedCardIds: [drawId], reason: expect.stringContaining('1 回目のドロー'),
    } });
  const sent = complete(searched, manual(searched.session, [send(first)]));
  expect(replayAction({ ...searched.session, state }, sent.session, 'commit').cards
    .find(card => card.location.zone === 'graveyard')).toMatchObject({ identity: { konamiId: 90006 } });
});

it.each([false, true])(
  'refuses both old reveal references and a redraw candidate after two returns (shuffled: %s)', shuffled => {
  const start = scene(undefined, [90006, 90008]);
  const candidates = start.opening.remaining.main.map(card => card.instanceId);
  const [first, second] = candidates;
  const later = 'instance:later-draw';
  const drawn = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'self',
    results: ([drawId, later] as const).map(resultId => ({ kind: 'unknown', resultId, candidates })),
  }]));
  const returned = complete(drawn, manual(drawn.session,
    [returnToDeck(drawId), returnToDeck(later), ...(shuffled ? [shuffle] : [])]));
  const searched = complete(returned, manual(returned.session, [searchDeck(first)]));
  const reveal = (instanceId: typeof first) => ({ kind: 'reveal', card: { instanceId,
    location: hand }, toPlayer: 'opponent', observedInstanceId: first } as const);
  const redraw = (instanceId: typeof first) => ({ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: 'instance:redraw', candidates: [instanceId] }],
  } as const);
  for (const [operation, valid, id] of [
    [reveal(drawId), reveal(first), drawId],
    [reveal(later), reveal(first), later],
    [redraw(drawId), redraw(second), drawId],
  ] as const) {
    const { session } = searched;
    const before = structuredClone(session.state);
    expect(commitMoveDraft(session, manual(session, [operation])))
      .toMatchObject({ kind: 'refusal', diagnostic: {
        status: '情報不足', unnamedCardIds: [id], reason: expect.stringContaining('1 手目「'),
      } });
    const allowed = complete(searched, manual(session, [valid]));
    const state = roundTrip(session.state);
    const [pass, { executable }] = allowed.session.nodes.slice(session.nodes.length);
    const ready = valueOf(applyNode(state, pass.executable, session.catalog));
    const beforeRefusal = structuredClone(ready);
    const laterNode = { ...executable, clauses: executable.clauses.map(clause =>
      ({ ...clause, operations: [operation] })) };
    expect(applyNode(ready, laterNode, session.catalog)).toMatchObject({
      ok: false, status: '情報不足', diagnostic: { unnamedCardIds: [id] },
    });
    expect(session.state).toEqual(before);
    expect(state).toEqual(roundTrip(before));
    expect(ready).toEqual(beforeRefusal);
  }
});

it('names the later evaluator-7 draw in the composer and response list after an evaluator-6 draw', () => {
  const response = definition([], { timing: { opportunity: 'response', phases: ['main1'] },
    conditions: [{ kind: 'present', selector: { zones: ['deck'], side: 'other', konamiIds: [90006] },
      minimum: 1 }] });
  const start = withEffects(scene(undefined, [90002, 90006, 90008]), response);
  const [first, ...remaining] = start.opening.remaining.main.map(card => card.instanceId);
  const opened = complete(fromSession(start), manual(start, [draw(start, first)]));
  const row = opened.session.nodes.at(-1)!;
  const { id } = row.executable;
  const versions = { ...row.executable.versions, evaluator: '6' };
  const legacy = { ...opened.book, nodes: { ...opened.book.nodes, [id]: {
    executable: { ...row.executable, versions }, historical: { ...row.historical, versions },
  } } };
  const mixed = valueOf(openBookBranch(legacy, opened.ref.id, start.catalog, db.getCard));
  const editor = complete(mixed, manual(mixed.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: remaining }] }]));
  const drawn = editor.session;
  const answer = queryDeckPresence(drawn.state, 90006, start.catalog);
  if (answer.presence !== 'undetermined') throw new Error('Expected an unnamed draw');
  expect(answer.diagnostic.reason).toContain('（ドロー）');
  expect(answer.diagnostic.reason).not.toContain('回目');
  const reason = describeRouteDiagnostic(drawn, drawn.state, answer.diagnostic).reason;
  const label = `2 手目「${drawn.nodes.at(-1)!.historical.summary}」（2 回目のドロー）`;
  expect(reason).toContain(label);
  expect(reason).not.toContain('instance:');
  const points = valueOf(listWarnedResponsePoints(editor.book, editor.ref,
    [response.konamiId], start.catalog, db.getCard));
  expect(points.at(-1)).toMatchObject({ marked: false, cards: [{ kind: 'undecidable',
    effects: [{ reason: expect.stringContaining(label), missingFacts: [{
      reason: expect.stringContaining(label), unnamedCardIds: [drawId],
    }] }],
  }] });
});

it('separates the opponent label from the draw or banish ordinal with a space', () => {
  const state = { ...scene().state, recordedDeckActions: [
    { player: 'opponent', kind: 'draw', results: ['instance:opponent-draw'] },
    { player: 'opponent', kind: 'banishTop', results: [null, 'instance:opponent-banished'] },
  ] } as const;
  const { reason } = unnamedCardsDiagnostic(state, ['instance:opponent-draw', 'instance:opponent-banished']);
  expect(reason).toContain('相手の 1 回目のドロー、相手の 1 回目のデッキの上からの除外の 2 枚目');
  const partial = { ...state, history: [{ nodeId: 'node:legacy', usageTransitions: [] }] } as const;
  expect(unnamedCardsDiagnostic(partial, ['instance:opponent-draw']).reason)
    .toContain('（相手のドロー）');
});

it.each([90006, 90008])('keeps the former draw ambiguous after searching %i from its shuffled pool', cid => {
  const start = scene(undefined, [90006, 90008]);
  const initial = fromSession(start);
  const drawn = complete(initial, manual(initial.session, [draw(start), {
    kind: 'move', reason: 'return', cause: 'effect', card: { instanceId: drawId, location: hand },
    to: main,
  }, { kind: 'shuffle', player: 'self', outcome: 'unknown' }]));
  const target = start.opening.remaining.main.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === cid)!;
  const remaining = cid === 90006 ? 90008 : 90006;
  const search = { kind: 'move', reason: 'addToHand', cause: 'effect',
    card: { instanceId: target.instanceId, location: main }, to: hand } as const;
  const before = structuredClone(drawn.session.state);
  const searched = complete(drawn, manual(drawn.session, [search])).session;
  const replayed = replayAction(drawn.session, searched);
  expect(replayed).toEqual(searched.state);
  expect(drawn.session.state).toEqual(before);
  for (const state of [searched.state, valueOf(decodeGameState(JSON.parse(JSON.stringify(replayed))))]) {
    expect(queryDeckPresence(state, remaining, start.catalog)).toEqual({ presence: 'present' });
    expect(queryDeckPresence(state, remaining, start.catalog, 'self', 'self', undefined, [drawId]))
      .toMatchObject({ presence: 'undetermined', diagnostic: {
        unnamedCardIds: [drawId], reason: expect.stringContaining('1 回目のドロー'),
      } });
    expect(state.retiredDeckResults).toEqual([drawId]);
    expect(state.cards.some(card => card.recordedAliases?.includes(drawId))).toBe(false);
  }
});

it.each([{ attributes: { monsterTypes: ['xyz'] } }, { konamiIds: [90103] }] as const)(
  'checks the original Main Deck restriction after face-up banishment (%o)', traits => {
    const selector: Selector = { zones: ['deck', 'banished'], side: 'actor', ...traits };
    const effect = definition([], { conditions: [{ kind: 'present', selector, minimum: 1 }],
      timing: { opportunity: 'response', phases: ['main1'] } });
    const { ready } = namedSearchScene([], 'exact', {}, true);
    const base = withEffects(ready, effect);
    const slot = base.opening.remaining.main[0].instanceId;
    const operation: RecordedOperation = { kind: 'banishTop', player: 'self', face: 'up',
      results: [{ kind: 'unknown', resultId: 'instance:banished-main', candidates: [slot] }] };
    const book = fromSession(base);
    const banished = complete(book, manual(book.session, [operation])).session;
    const source = banished.opening.hand[0].card.instanceId;
    const extra = base.opening.remaining.extra.find(card =>
      card.identity.kind === 'known' && card.identity.konamiId === 90103)!;
    const control = prepareCard(banished, extra.instanceId, { zone: 'banished', player: 'self',
      face: 'up' });
    expect(banished.state.cards.find(card => card.instanceId === 'instance:banished-main'))
      .toMatchObject({ identity: { kind: 'anonymous' }, location: { zone: 'banished', face: 'up' } });
    const race = definition([], { conditions: [{ kind: 'present', minimum: 1,
      selector: { zones: ['banished'], side: 'actor', attributes: { race: 'warrior' } } }] });
    expect(checkActivationConditions(banished.state, banished.catalog, race, 'self',
      banished.state.cards[0], null)).toMatchObject({ kind: 'undecidable', finding: {
      unnamedCardIds: ['instance:banished-main'],
      reason: 'カード名が未確定です（1 回目のデッキの上からの除外）。名前を指定すると判定できます。',
    } });
    for (const [route, isLegal] of [[banished, false], [control, true]] as const) {
      const answer = runActivation(route, source, effect);
      expect(answer.direct).toMatchObject(isLegal ? { ok: true, judgment: { status: '合法' } }
        : { ok: false, status: '条件を満たさない' });
      expect(answer.composed).toMatchObject(isLegal ? { kind: 'complete' }
        : { kind: 'refusal', diagnostic: { status: '条件を満たさない' } });
      expect(route.state).toEqual(answer.before);
    }
  });

it.each([['spellTrap', 90002], ['fieldSpell', 90004]] as const)(
  'uses a Set card’s zone but does not read its printed name in %s', (zone, cid) => {
    for (const criterion of ['zone', 'name', 'kind'] as const) {
      const selector: Selector = { zones: [zone], side: 'other',
        ...(criterion === 'name' && { konamiIds: [cid] }),
        ...(criterion === 'kind' && { attributes: { kinds: ['spell'] } }) };
      const effect = definition([clause('pick', { kind: 'choose' }, { choices: [{
        kind: 'targets', key: 'target', selector, minimum: 1, maximum: 1,
      }] })]);
      const base = withEffects(scene(), effect);
      const source = base.state.cards[0].instanceId;
      const target = base.state.cards.find(card => card.identity.kind === 'known'
        && card.identity.konamiId === cid)!.instanceId;
      for (const face of ['up', 'down'] as const) {
        const location = { ...fieldSpellTrap(0, face, 'opponent'), zone };
        const route = prepareCard(base, target, location);
        const clauses = [{ clauseKey: 'pick', phase: 'activation', status: 'applied', operations: [],
          choices: [{ kind: 'targets', choiceKey: 'target', cards: [target] }] }] as const;
        const result = runActivation(route, source, effect,
          question => question.kind === 'targets' ? select(target) : undefined, clauses);
        const isLegal = face === 'up' || criterion === 'zone';
        expect(result.direct).toMatchObject(isLegal ? { ok: true, judgment: { status: '合法' } }
          : { ok: false, status: '条件を満たさない' });
        expect(result.composed).toMatchObject(isLegal ? { kind: 'complete' }
          : { kind: 'refusal', diagnostic: { status: '条件を満たさない' } });
        if (face === 'down' && criterion === 'name') {
          const prior = directActivation(route.state, source, effect, 'self', clauses);
          expect(applyNode(route.state, { ...prior, versions: { ...prior.versions, evaluator: '6' } },
            route.catalog, 'replay')).toMatchObject({ ok: true, judgment: { status: '合法' } });
        }
        expect(route.state).toEqual(result.before);
      }
    }
  });

it('describes the exact draw and card position for a dependent target and condition', () => {
  const selector = { zones: ['hand'], side: 'actor', konamiIds: [90006] } as const;
  const picking = definition([clause('pick', { kind: 'choose' }, { choices: [{
    kind: 'targets', key: 'target', selector, minimum: 1, maximum: 1,
  }] })], { timing: { opportunity: 'response', phases: ['main1'] } });
  const base = withEffects(scene(undefined, [90008, 90008, 90006]), picking);
  const [named, ...couldDraw] = base.opening.remaining.main.map(card => card.instanceId);
  const results = ['instance:first-in-draw', 'instance:second-in-draw'] as const;
  const book = fromSession(base);
  const drawn = complete(book, manual(book.session, [draw(base, named), {
    kind: 'draw', player: 'self',
    results: results.map(resultId => ({ kind: 'unknown', resultId, candidates: couldDraw })),
  }])).session;
  const source = drawn.state.cards[0];
  const target = results[1];
  const picked = runActivation(drawn, source.instanceId, picking,
    question => question.kind === 'targets' ? select(target) : undefined,
    [{ clauseKey: 'pick', phase: 'activation', status: 'applied', operations: [],
      choices: [{ kind: 'targets', choiceKey: 'target', cards: [target], fromHand: ['self'] }] }]);
  for (const result of [picked.direct, picked.composed]) {
    expect(result).toMatchObject({ diagnostic: {
      unnamedCardIds: [target], reason: expect.stringContaining('2 回目のドローの 2 枚目'),
    } });
    if (!('diagnostic' in result) || !result.diagnostic) throw new Error('Expected refusal');
    expect(result.diagnostic.reason).not.toContain('instance:');
  }
  expect(picked.composed).toMatchObject({ diagnostic: { reason: expect.stringContaining(
    `1 手目「${drawn.nodes.at(-1)!.historical.summary}」`,
  ) } });
  const condition = definition([], { conditions: [{ kind: 'present', minimum: 2,
    selector: { ...selector, konamiIds: [90006, 90008] } }] });
  const verdict = checkActivationConditions(drawn.state, drawn.catalog, condition, 'self', source, null);
  expect(verdict.kind).toBe('satisfied');
  expect(drawn.state).toEqual(picked.before);
});
