import { expect, it } from 'vitest';
import { applyNode, applyOperations, getExpectedUsageTransitions, queryResponseEligibility, type Catalog, type Condition,
  type EffectDefinition, type GameState, type InstanceId, type LocatedCard, type Player } from '../../src/core';
import { checkCopyUsage } from '../../src/core/history/copyUsage';
import { checkRestrictions } from '../../src/core/operations/restrictions';
import { commitMoveDraft, recordBookLanding, getBookRevision } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activation, clause as outcome } from '../core/helpers/historyNodes';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, definition, reference, select, selectorChoice, withEffects } from '../moves/draftScene';
import { scene } from '../moves/scene';
import { complete, fromSession, manual } from '../moves/selectionScene';

const window = { kind: 'afterProcedure', id: 'window:trial' } as const;
const timing = { phases: ['main1'], opportunity: 'response' } as const;

function direct(state: GameState, source: LocatedCard, effect: EffectDefinition, catalog: Catalog,
  actor: Player, clauses: ReturnType<typeof outcome>[] = []) {
  const step = activation(state, 'trial-reply', source, actor, state.chain?.id);
  const pin = reference(effect);
  const lifecycle = { ...step.lifecycle, link: { ...step.lifecycle.link, effect: pin } };
  const usageTransitions = effect.usage.flatMap(policy =>
    getExpectedUsageTransitions(state, step, pin, policy, true, source, lifecycle.link) ?? []);
  return applyNode(state, { ...step, lifecycle, clauses, usageTransitions,
    versions: { ...step.versions, definitions: [pin] } }, catalog);
}

it('[V85.Query.HiddenTarget] requires a target the responder can distinguish and commits it after a reveal', () => {
  const selector = { side: 'other', zones: ['hand'], konamiIds: [90002] } as const;
  const choose = { ...selectorChoice('pick', selector), kind: 'targets' } as const;
  const effect = definition([clause('choose', { kind: 'choose' }, { choices: [choose] })], { timing });
  const initial = withEffects(scene([90002, 90002, 90001, 90003, 90004], [90002, 90006, 90008]), effect);
  const source = { instanceId: 'instance:reply', identity: { kind: 'known', konamiId: effect.konamiId },
    owner: 'opponent', location: { zone: 'hand', player: 'opponent' }, knownTo: ['opponent'] } as const;
  const state: GameState = { ...initial.state, window, cards: [...initial.state.cards, source] };
  const [first, second] = state.cards.filter(card => card.location.zone === 'hand'
    && card.identity.kind === 'known' && card.identity.konamiId === 90002);
  const query = (board: GameState) =>
    queryResponseEligibility(board, window, reference(effect), initial.catalog, { player: 'opponent', source });
  const commit = (board: GameState, target: LocatedCard) => direct(board, source, effect, initial.catalog,
    'opponent', [{ ...outcome('choose', 'activation'), choices: [
      { kind: 'targets', choiceKey: 'pick', cards: [target.instanceId] }] }]);
  const before = structuredClone(state);
  expect(query(state)).toMatchObject({ kind: 'undecidable', code: 'hand-selection-unknown' });
  expect(commit(state, first)).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'hand-selection-unknown' } });
  expect(state).toEqual(before);
  const revealed = valueOf(applyOperations(state, [{ kind: 'reveal', card: second,
    observedInstanceId: second.instanceId, toPlayer: 'opponent' }], {
    nodeId: 'node:reveal', catalog: initial.catalog }));
  expect(query(revealed)).toMatchObject({ kind: 'can', facts: { clauses: [
    { choices: [{ cards: [second.instanceId] }] }] }, missingFacts: [] });
  expect(commit(revealed, second)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(commit(revealed, first)).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'hand-selection-unknown' } });
  const draft = inspectAction({ ...initial, state: revealed }, { kind: 'activation',
    source: source.instanceId, actor: 'opponent' }, prompt => {
    if (prompt.kind !== 'targets') return;
    expect(prompt.candidates.map(card => card.id)).toContain(second.instanceId);
    return select(second.instanceId);
  });
  expect(draft.read).toMatchObject({ kind: 'complete' });
});

it('[V85.Query.SourceOriginals] [V85.Query.DifferentOriginalRefusals] [V85.Query.SourceAliasCommit] checks the same announced activation on the possible originals of a drawn source [V83.activationCopyFacts.checkActivationCopyFacts.failNode.S6d6efa967f8638b8] [V83.activationCopyFacts.checkActivationCopyFacts.failNode.Sdd79ffe64d169ec5] [V83.activationCopyFacts.checkActivationCopyFacts.failUnknownFact.S6194cb6e1005c4fc] [V83.activationCopyFacts.checkActivationCopyFacts.failUnknownFact.Sbea5e61e6e355db8] [V83.copyUsage.checkCopyUsage.failNode.S7951bfa70d989238] [V83.copyUsage.checkCopyUsage.failUnknownFact.Sbe8acbf187feb616]', () => {
  const policy = { key: 'once-per-instance', scope: 'instance', period: 'turn', limit: 1,
    reserveAt: 'activation', consumeOn: 'use' } as const;
  const effect = definition([], { timing, konamiId: 90006, usage: [policy] });
  const initial = withEffects(scene(undefined, [90006, 90006]), effect);
  const [first, second] = initial.opening.remaining.main.map(card => card.instanceId);
  const source = { instanceId: 'instance:drawn-source', location: { zone: 'hand', player: 'self' } } as const;
  const editor = complete(fromSession(initial), manual(initial, [
    { kind: 'shuffle', player: 'self', outcome: 'specified', order: {
      knownTop: [first], unordered: [second], knownBottom: [] } },
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: source.instanceId,
      candidates: [first, second] }] },
  ]));
  const { state, catalog } = editor.session;
  expect(new Set(state.cards.find(card => card.instanceId === source.instanceId)?.possibleInstances?.self))
    .toEqual(new Set([first, second]));
  const isRestricted = (instanceId: InstanceId) => ({
    id: instanceId, player: 'self', source: { instanceId, location: source.location },
    startsAt: 'node:activate-lock',
    definition: { key: 'cannot-activate', action: 'activate', starts: 'activation', duration: 'endOfTurn',
      forbidden: { side: 'actor', zones: ['hand'], relation: 'effectSource' } },
  } as const);
  const usedSecond = { turn: state.turn, consumed: 1, reservations: [],
    subject: { scope: 'instance', player: 'self', instanceId: second, policyKey: policy.key } } as const;
  const usedFirst = { ...usedSecond, subject: { ...usedSecond.subject, instanceId: first } };
  const checking = activation(state, 'copy-usage', source);
  expect(checkCopyUsage({ ...state, usages: [usedSecond] }, checking, source, policy))
    .toMatchObject({ status: '情報不足', diagnostic: { factKey: 'copyUsage' } });
  expect(checkCopyUsage({ ...state, usages: [usedFirst, usedSecond] }, checking, source, policy))
    .toMatchObject({ status: '条件を満たさない', diagnostic: { code: 'usage-limit-reached' } });
  function query(restricted: InstanceId[], usages: GameState['usages'] = []) {
    const board = { ...state, restrictions: restricted.map(isRestricted), usages };
    const snapshot = structuredClone(board);
    const answer = queryResponseEligibility(board, board.window!, reference(effect), catalog,
      { player: 'self', source });
    if (restricted.length || usages.length) {
      const isUniversal = restricted.length === 2 || usages.length === 2
        || (restricted.includes(first) && usages.length);
      const status = isUniversal ? '条件を満たさない' : '情報不足';
      expect(direct(board, source, effect, catalog, 'self')).toMatchObject({ ok: false, status });
      const session = { ...editor.session, state: board };
      const draft = inspectAction(session, { kind: 'activation', source: source.instanceId });
      expect(commitMoveDraft(session, draft.draft)).toMatchObject({
        kind: 'refusal', diagnostic: { status },
      });
    }
    expect(board).toEqual(snapshot);
    return answer;
  }
  expect(query([])).toMatchObject({ kind: 'can', code: 'response-available', facts: { assumedInHand: false } });
  expect(direct(state, source, effect, catalog, 'self')).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(query([first, second])).toMatchObject({ kind: 'cannot', code: 'restriction-violated', missingFacts: [] });
  for (const original of [first, second]) {
    expect(query([original])).toMatchObject({ kind: 'undecidable', code: 'selector-fact-unknown',
      missingFacts: [{ code: 'selector-fact-unknown', factKey: 'copyRestriction',
        detail: source.instanceId }] });
  }
  expect(query([], [usedSecond])).toMatchObject({ kind: 'undecidable', code: 'selector-fact-unknown',
    missingFacts: [{ code: 'selector-fact-unknown', factKey: 'copyUsage' }] });
  expect(query([], [usedFirst, usedSecond])).toMatchObject({
    kind: 'cannot', code: 'usage-limit-reached', missingFacts: [],
  });
  const limitTwo = { ...effect, usage: [{ ...policy, limit: 2 }] };
  const revised = withEffects(initial, limitTwo).catalog;
  const once = { ...state, usages: [usedSecond] };
  expect(queryResponseEligibility(once, once.window!, limitTwo, revised,
    { player: 'self', source }).kind).toBe('can');
  expect(direct({ ...once, restrictions: [isRestricted(first)] }, source, limitTwo, revised, 'self'))
    .toMatchObject({ ok: false, status: '情報不足', diagnostic: { factKey: 'copyRestriction' } });
  expect(query([first], [usedSecond])).toMatchObject({
    kind: 'cannot', code: 'response-originals-refused', missingFacts: [],
  });
  const pinned = { ...state, restrictions: [isRestricted(source.instanceId)] };
  expect(direct(pinned, source, effect, catalog, 'self')).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic: { code: 'restriction-violated' },
  });
  const firstOnly = isRestricted(first);
  const bound = { ...firstOnly, definition: { ...firstOnly.definition,
    forbidden: { zones: ['hand'], side: 'actor' } as const,
    exceptAny: [firstOnly.definition.forbidden] } };
  const compacted = { ...state, layouts: { ...state.layouts!, self: [] },
    limitedViews: ['self'] as const, restrictions: [bound, isRestricted(second)] };
  expect(checkRestrictions(compacted, catalog, 'self', source, 'activate', '7')).toMatchObject({
    status: '情報不足', diagnostic: { factKey: 'copyRestriction' },
  });
});

it('[V85.Query.FaceDownSource] keeps the same ordinary field effect unavailable only while its source is face-down', () => {
  const effect = definition([], { timing });
  const initial = withEffects(scene(), effect);
  const original = initial.state.cards[0];
  for (const face of ['up', 'down'] as const) {
    const source = { ...original, location: { zone: 'monster', player: 'self', controller: 'self',
      slot: 0, face, position: 'defense', occurrenceId: 'occurrence:field-reply' } } as const;
    const state = { ...initial.state, window, cards: [source, ...initial.state.cards.slice(1)] };
    const answer = queryResponseEligibility(state, window, reference(effect), initial.catalog, { player: 'self', source });
    expect(answer).toMatchObject(face === 'up'
      ? { kind: 'can', missingFacts: [] }
      : { kind: 'cannot', code: 'activation-source-face-down', missingFacts: [] });
    const expected = face === 'up'
      ? { ok: true, judgment: { status: '合法' } }
      : { ok: false, status: '条件を満たさない', diagnostic: { code: 'activation-source-face-down' } };
    expect(direct(state, source, effect, initial.catalog, 'self')).toMatchObject(expected);
    const draft = inspectAction({ ...initial, state }, { kind: 'activation', source: source.instanceId });
    expect(draft.read).toMatchObject(face === 'up' ? { kind: 'complete' }
      : { kind: 'refusal', diagnostic: { code: 'activation-source-face-down' } });
  }
});

it('[V85.Query.HandPlacement] distinguishes mandatory face-up placement from a mandatory face-down placement', () => {
  const konamiId = 90002;
  const initial = scene([konamiId, 90001, 90001, 90003, 90004]);
  const source = initial.state.cards[0];
  const state = { ...initial.state, window };
  for (const face of ['up', 'down'] as const) {
    const to = { zone: 'spellTrap', player: 'self', controller: 'self', slot: 0, face,
      position: 'spellTrap', occurrenceId: 'occurrence:spell-reply' } as const;
    const placement = { kind: 'move', cause: 'rule', reason: 'place', to: 'spellTrap', destinationFace: face,
      selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' } } as const;
    const effect = definition([clause('place', placement)], { konamiId, timing, domain: 'spellTrap' });
    const configured = withEffects(initial, effect).catalog;
    const catalog = { ...configured, cards: configured.cards.map(card =>
      card.konamiId === konamiId ? { ...card, isQuickPlaySpell: true } : card) };
    const answer = queryResponseEligibility(state, window, reference(effect), catalog, { player: 'self', source });
    expect(answer).toMatchObject(face === 'up' ? { kind: 'can', missingFacts: [] }
      : { kind: 'cannot', code: 'hand-activation-placement', missingFacts: [] });
    const result = direct(state, source, effect, catalog, 'self', [
      outcome('place', 'activation', { kind: 'move', cause: 'rule', reason: 'place', card: source, to }),
    ]);
    expect(result).toMatchObject(face === 'up' ? { ok: true, judgment: { status: '合法' } }
      : { ok: false, status: '条件を満たさない', diagnostic: { code: 'hand-activation-placement' } });
    const snapshot = structuredClone(state);
    const session = { ...initial, state, catalog };
    const draft = inspectAction(session, { kind: 'activation', source: source.instanceId },
      prompt => prompt.kind === 'slot' ? select('spellTrap/self/0') : undefined);
    if (face === 'up') {
      expect(draft.read.kind).toBe('complete');
      expect(confirm(session, draft.draft).nodes.at(-1)?.historical.judgment.status).toBe('合法');
    } else {
      expect(commitMoveDraft(session, draft.draft)).toMatchObject({ kind: 'refusal',
        diagnostic: { code: 'hand-activation-placement', status: '条件を満たさない' } });
    }
    expect(state).toEqual(snapshot);
  }
});

it('[V85.Query.NameDeclaration] leaves the declaration unverified until the player supplies a name', () => {
  const effect = definition([clause('name', { kind: 'declareName' }, {
    choices: [{ kind: 'declareName', key: 'announce' }],
  })], { timing });
  const initial = withEffects(scene(), effect);
  const source = initial.state.cards[0];
  const editor = complete(fromSession(initial), manual(initial, [
    { kind: 'payLifePoints', player: 'self', amount: 100 },
  ]));
  const { session } = editor;
  const before = structuredClone(session.state);
  const result = queryResponseEligibility(session.state, session.state.window!, reference(effect), session.catalog,
    { player: 'self', source });
  expect(result).toMatchObject({ kind: 'undecidable', code: 'activation-cost-unverified',
    missingFacts: [{ code: 'activation-cost-unverified' }] });
  const draft = inspectAction(session, { kind: 'activation', source: source.instanceId }, prompt =>
    prompt.kind === 'declareName' ? { kind: 'name', konamiId: 90002 } : undefined);
  expect(draft.read.kind).toBe('complete');
  const committed = confirm(session, draft.draft);
  const { executable, historical } = committed.nodes.at(-1)!;
  expect(historical.judgment.status).toBe('合法');
  expect(executable.clauses[0].choices).toMatchObject([
    { kind: 'declareName', choiceKey: 'announce', konamiId: 90002 },
  ]);
  expect(applyNode(session.state, executable, session.catalog))
    .toMatchObject({ ok: true, judgment: { status: '合法' }, value: committed.state });
  expect(session.state).toEqual(before);
});

it('[V85.Condition.DamageStep] verifies Main Phase 1 and treats an unspecified Battle Phase step as unknown', () => {
  const effect = definition([], {
    timing: { ...timing, phases: ['main1', 'battle'] }, conditions: [{ kind: 'outsideDamageStep' }],
  });
  const initial = withEffects(scene(), effect);
  const board = { ...initial.state, window };
  const source = board.cards[0];
  for (const phase of ['main1', 'battle'] as const) {
    const state = { ...board, phase };
    const answer = queryResponseEligibility(state, window, reference(effect), initial.catalog,
      { player: 'self', source });
    expect(answer).toMatchObject(phase === 'main1' ? { kind: 'can', missingFacts: [] }
      : { kind: 'undecidable', code: 'battle-step-unknown', missingFacts: [{ code: 'battle-step-unknown' }] });
    expect(direct(state, source, effect, initial.catalog, 'self')).toMatchObject({
      ok: true, judgment: { status: phase === 'main1' ? '合法' : '情報不足' },
    });
  }
});

it('[V85.Query.Window] [V85.Query.Timing] distinguishes a fixed valid window from the stale window and wrong opportunity', () => {
  const effect = definition([], { timing });
  const initial = withEffects(scene(), effect);
  const state = { ...initial.state, window };
  const source = state.cards[0];
  const premise = { player: 'self', source } as const;
  const stale = { ...window, id: 'window:stale' as const };
  const boundToStale = { ...state, window: stale };
  const before = structuredClone(state);
  expect(queryResponseEligibility(state, window, reference(effect), initial.catalog, premise).kind).toBe('can');
  expect(direct(state, source, effect, initial.catalog, 'self'))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(queryResponseEligibility(state, stale, reference(effect), initial.catalog, premise))
    .toMatchObject({ kind: 'cannot', code: 'window-mismatch', missingFacts: [] });
  const node = activation(boundToStale, 'stale-reply', source);
  const pin = reference(effect);
  expect(applyNode(state, { ...node, versions: { ...node.versions, definitions: [pin] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: pin } } }, initial.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
  const wrong = { ...effect, timing: { ...timing, opportunity: 'linkResponse' as const } };
  const revised = withEffects(initial, wrong).catalog;
  expect(queryResponseEligibility(state, window, pin, revised, premise))
    .toMatchObject({ kind: 'cannot', code: 'effect-timing-invalid', missingFacts: [] });
  expect(direct(state, source, wrong, revised, 'self'))
    .toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  expect(state).toEqual(before);
});

it('[V85.Query.WindowGuards] stops at a recorded pending trigger, an inconsistent window, or a finished duel', () => {
  const effect = definition([], { timing });
  const initial = withEffects(scene(), effect);
  const state = { ...initial.state, window };
  const source = state.cards[0];
  const pin = reference(effect);
  const premise = { player: 'self', source } as const;
  const trigger = { ...pin, effectKey: 'other-effect' };
  const validHistory: GameState['history'] = [{ nodeId: 'node:procedure', windowId: window.id,
    usageTransitions: [] }];
  const brokenHistory: GameState['history'] = [{ ...validHistory[0], windowId: 'window:other' }];
  const cases = [
    [{ ...state, pendingTriggers: [{ effect: trigger, source }] }, 'trigger-order-invalid'],
    [{ ...state, history: brokenHistory }, 'invalid-link-window'],
    [{ ...state, players: { ...state.players, opponent: { ...state.players.opponent, lifePoints: 0 } } }, 'duel-ended'],
  ] as const;
  const valid = { ...state, history: validHistory };
  expect(queryResponseEligibility(valid, window, pin, initial.catalog, premise).kind).toBe('can');
  expect(direct(valid, source, effect, initial.catalog, 'self')).toMatchObject({ ok: true, judgment: { status: '合法' } });
  for (const [board, code] of cases) {
    const before = structuredClone(board);
    expect(queryResponseEligibility(board, window, pin, initial.catalog, premise))
      .toMatchObject({ kind: 'cannot', code, missingFacts: [] });
    expect(direct(board, source, effect, initial.catalog, 'self')).toMatchObject({ ok: false, diagnostic: { code } });
    expect(board).toEqual(before);
  }
});

it('[V85.Query.FixedPayment] distinguishes a payable fixed cost from an unaffordable payment', () => {
  const effect = definition([clause('pay', { kind: 'payLifePoints', amount: 1000 })], { timing });
  const initial = withEffects(scene(), effect);
  const source = initial.state.cards[0];
  const pay = outcome('pay', 'activation', { kind: 'payLifePoints', player: 'self', amount: 1000 });
  for (const lifePoints of [1000, 999]) {
    const state = { ...initial.state, window,
      players: { ...initial.state.players, self: { ...initial.state.players.self, lifePoints } } };
    const before = structuredClone(state);
    const answer = queryResponseEligibility(state, window, reference(effect), initial.catalog,
      { player: 'self', source });
    expect(answer).toMatchObject(lifePoints >= 1000 ? { kind: 'can',
      facts: { clauses: [{ operations: pay.operations }] } } : { kind: 'cannot',
      code: 'life-point-payment-invalid', missingFacts: [] });
    expect(direct(state, source, effect, initial.catalog, 'self', [pay])).toMatchObject(lifePoints >= 1000
      ? { ok: true, value: { players: { self: { lifePoints: 0 } } }, judgment: { status: '合法' } }
      : { ok: false, diagnostic: { code: 'life-point-payment-invalid' } });
    expect(state).toEqual(before);
  }
});

it('[V85.Condition.DeckPresence] compares a known deck copy, an empty matching pool, and an unregistered deck', () => {
  const selector = { side: 'actor', zones: ['deck'], konamiIds: [90006] } as const;
  for (const kind of ['present', 'absent'] as const) {
    const condition = kind === 'present' ? { kind, selector, minimum: 1 } : { kind, selector };
    const effect = definition([], { timing, conditions: [condition] });
    for (const [actor, hasCard] of [['self', true], ['self', false], ['opponent', false]] as const) {
      const initial = withEffects(scene(undefined, [hasCard ? 90006 : 90005]), effect);
      const initialCard = initial.state.cards[0];
      const source = actor === 'self' ? initialCard : { ...initialCard, instanceId: 'instance:opponent-reply' as const,
        owner: 'opponent' as const, location: { zone: 'hand', player: 'opponent' } as const,
        knownTo: ['opponent'] as const, possibleInstances: undefined };
      const state = { ...initial.state, window,
        cards: actor === 'self' ? initial.state.cards : [...initial.state.cards, source] };
      const answer = queryResponseEligibility(state, window, reference(effect), initial.catalog, { player: actor, source });
      const commit = direct(state, source, effect, initial.catalog, actor);
      if (actor === 'opponent') {
        expect(answer).toMatchObject({ kind: 'undecidable', code: 'deck-presence-unknown',
          missingFacts: [{ code: 'deck-presence-unknown' }] });
        expect(commit).toMatchObject({ ok: true, judgment: { status: '情報不足',
          finding: { code: 'deck-presence-unknown' } } });
      } else if (hasCard === (kind === 'present')) {
        expect(answer.kind).toBe('can');
        expect(commit).toMatchObject({ ok: true, judgment: { status: '合法' } });
      } else {
        expect(answer).toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet' });
        expect(commit).toMatchObject({ ok: false, status: '条件を満たさない',
          diagnostic: { code: 'activation-condition-unmet' } });
      }
    }
  }
});

it('[C85.Consumer.FollowUps] preserves confirmed and unconfirmed effects with the recorded landing', () => {
  const allowed = definition([], { timing });
  const condition: Condition = { kind: 'unsupported', sourceText: '確認していない条件', evidenceId: 'evidence' };
  const unknown = { ...allowed, effectKey: 'unknown', conditions: [condition] };
  const denied = { ...allowed, effectKey: 'denied', conditions: [{ kind: 'present', minimum: 1,
    selector: { zones: ['graveyard'], side: 'actor', konamiIds: [90004] } }] as Condition[] };
  const initial = fromSession(withEffects(scene(), allowed, unknown, denied));
  const source = initial.session.state.cards[0];
  const editor = complete(initial, { request: { kind: 'procedure', procedure: 'normal' },
    answers: [select(source.instanceId), select('monster/self/0')] });
  const state = editor.session.state;
  const recorded = valueOf(recordBookLanding(editor));
  const result = valueOf(getBookRevision(recorded.book, recorded.ref));
  const located = state.cards.find(card => card.instanceId === source.instanceId)!;
  const responses = [allowed, unknown, denied].map(effect => queryResponseEligibility(
    state, state.window!, reference(effect), editor.session.catalog, { player: 'self', source: located }));
  expect(responses.map(answer => answer.kind)).toEqual(['can', 'undecidable', 'cannot']);
  expect(result.landingFacts?.effects.filter(row => row.source.instanceId === source.instanceId)
    .map(row => [row.effect.effectKey, row.status])).toEqual([
    [allowed.effectKey, 'proven-at-window'], [unknown.effectKey, 'unused-in-record'],
    [denied.effectKey, 'unused-in-record'],
  ]);
  expect(direct(state, located, allowed, editor.session.catalog, 'self'))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
});
