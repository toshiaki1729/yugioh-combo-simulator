import { expect, it } from 'vitest';
import { applyNode, introduceHandCard, queryResponseEligibility, type EffectDefinition,
  type Player } from '../../src/core';
import { evaluateNode } from '../../src/core/history/applyNode';
import { commitMoveDraft, listWarnedResponsePoints, startWindowForkDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activation, clause as outcome } from '../core/helpers/historyNodes';
import { inspectAction } from './chainScene';
import { clause, definition, hand, question, reference, select, selectorChoice, withEffects } from './draftScene';
import { scene } from './scene';
import { complete, fromSession, manual, pay } from './selectionScene';

const timing = { opportunity: 'response', phases: ['main1'] } as const;
const otherHand = { side: 'other', zones: ['hand'] } as const;
const discard = { kind: 'move', reason: 'discard', cause: 'cost', selector: otherHand, to: 'graveyard' } as const;
const namedGrave = { side: 'other', zones: ['graveyard'], konamiIds: [90006] } as const;
const otherDiscard = clause('discard', discard);
const target = clause('target', { kind: 'choose' }, {
  choices: [{ ...selectorChoice('chosen', namedGrave), kind: 'targets' }] });
const drawId = 'instance:draw-0';

function observeDraw(effect: EffectDefinition, index: number, viewer: Player,
  handCards?: number[], remaining = [90006, 90008], revealedOpeningIndex?: number) {
  const initial = withEffects(scene(handCards, remaining), effect);
  const candidates = initial.opening.remaining.main.map(card => card.instanceId);
  const visible = revealedOpeningIndex === undefined ? undefined : initial.opening.hand[revealedOpeningIndex].card;
  return complete(fromSession(initial), manual(initial, [
    ...(visible ? [{ kind: 'reveal', card: { instanceId: visible.instanceId, location: { zone: 'hand', player: 'self' } },
      observedInstanceId: visible.instanceId, toPlayer: 'opponent' } as const] : []),
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drawId, candidates }] },
    { kind: 'reveal', card: { instanceId: drawId, location: { zone: 'hand', player: 'self' } },
      observedInstanceId: candidates[index], toPlayer: viewer },
  ]));
}

const names = [90006, 90008];
const opening = [90006, 90008, 90006, 90008, 90006];

it.each(['opponent', 'self'] as const)('requires %s to rule out a reserved original before paying with a draw', actor => {
  const other = actor === 'self' ? 'opponent' : 'self';
  const selector = { ...(actor === 'self' ? hand : otherHand), konamiIds: names };
  const effect = definition([clause('discard', { ...discard, selector })], { timing, konamiId: 90007 });
  const location = { zone: 'hand', player: 'self' } as const;
  function query(observed: number, viewer: Player | undefined, reserved: boolean) {
    const initial = withEffects(scene([90006, 90001, 90002, 90003, 90004], names, reserved ? [0] : []), effect);
    const first = initial.opening.hand[0].card.instanceId;
    const candidates = [first, ...initial.opening.remaining.main.map(card => card.instanceId)];
    const reveals = actor === 'opponent' ? initial.opening.hand.slice(1).map(({ card }) => ({
      kind: 'reveal', card: { instanceId: card.instanceId, location },
      observedInstanceId: card.instanceId, toPlayer: 'opponent',
    } as const)) : [];
    const shuffle = viewer ? { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const : {
      kind: 'shuffle', player: 'self', outcome: 'specified', order: {
        knownTop: [candidates[observed]], unordered: candidates.filter((_, i) => i !== observed), knownBottom: [],
      },
    } as const;
    const editor = complete(fromSession(initial), manual(initial, [...reveals,
      { kind: 'move', cause: 'effect', reason: 'return', card: { instanceId: first, location },
        to: { zone: 'deck', player: 'self' } },
      shuffle,
      { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drawId, candidates }] },
      ...(viewer ? [{ kind: 'reveal', card: { instanceId: drawId, location },
        observedInstanceId: candidates[observed], toPlayer: viewer } as const] : []),
    ]));
    const { state, catalog } = editor.session;
    const possibilities = state.cards.find(card => card.instanceId === drawId)!.possibleInstances!;
    const isKnown = viewer === actor || (actor === 'self' && viewer === 'opponent');
    expect(possibilities.actual).toEqual([candidates[observed]]);
    expect(new Set(possibilities[actor])).toEqual(new Set(isKnown ? [candidates[observed]] : candidates));
    const before = structuredClone(state);
    const answer = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: actor });
    if (actor === 'opponent') {
      const points = valueOf(listWarnedResponsePoints(editor.book, editor.ref, [effect.konamiId], catalog));
      expect(points).toMatchObject([{ marked: answer.kind === 'can', cards: [{ kind: answer.kind }] }]);
      const split = restrictDiscard(state, [[90006], [90008]]);
      expect(queryResponseEligibility(split, split.window!, reference(effect), catalog, { player: actor }).kind).toBe(answer.kind);
    }
    expect(state).toEqual(before);
    return answer;
  }
  const privateViewer = actor === 'opponent' ? other : undefined;
  for (const observed of [0, 1, 2]) {
    expect(query(observed, privateViewer, true)).toMatchObject({ kind: 'undecidable', code: 'activation-cost-unverified' });
    expect(query(observed, privateViewer, false).kind).toBe('can');
    if (actor === 'self') expect(query(observed, other, true).kind).toBe(observed === 0 ? 'undecidable' : 'can');
  }
  expect(query(0, actor, true).kind).toBe('undecidable');
  expect(query(1, actor, true).kind).toBe('can');
});

function restrictDiscard(state: ReturnType<typeof scene>['state'], exceptions: number[][]) {
  return { ...state, restrictions: [{ id: 'move-lock', player: 'opponent', source: state.cards[0],
    startsAt: 'node:lock', definition: { key: 'except', starts: 'activation', duration: 'endOfTurn',
      action: 'move', forbidden: otherHand, exceptAny: exceptions.map(konamiIds => ({ ...otherHand, konamiIds })) },
  } as const] };
}

it.each([0, 1])('proves split and combined discard exceptions for the same private draw %i', index => {
  const effect = definition([otherDiscard], { timing, konamiId: 90007 });
  const { state, catalog } = observeDraw(effect, index, 'self', opening).session;
  for (const exceptions of [[names], [[90006], [90008]], [[90008], [90006]], [[90006]]]) {
    const board = restrictDiscard(state, exceptions);
    const before = structuredClone(board);
    const result = queryResponseEligibility(board, board.window!, effect, catalog, { player: 'opponent' });
    if (exceptions.flat().length === 2) {
      expect(result).toMatchObject({ kind: 'can', facts: { clauses: [{ operations: [{
        reason: 'discard', card: { instanceId: drawId, location: { zone: 'hand', player: 'self' } },
      }] }] } });
    } else {
      expect(result).toMatchObject({ kind: 'undecidable', code: 'selector-fact-unknown' });
    }
    expect(board).toEqual(before);
  }
});

function disjunctiveResponse(hasTarget: boolean) {
  const selector = { ...otherHand, konamiIds: names };
  return definition([clause('cost', { ...discard, selector }, {
    choices: hasTarget ? [{ ...selectorChoice('chosen', { ...otherHand, zones: ['hand', 'deck'] }), kind: 'targets' }] : [],
  })], { timing, konamiId: 90007, conditions: [{ kind: 'any', conditions: names.map(id => ({
    kind: 'present', minimum: 1, selector: { ...otherHand, konamiIds: [id] },
  })) }] });
}

it.each([false, true])('proves an unbound discard and its disjunctive hand condition, third name=%s', third => {
  const effect = disjunctiveResponse(false);
  const remaining = third ? [...names, 90002] : names;
  for (const index of remaining.keys()) {
    const { state, catalog } = observeDraw(effect, index, 'self', opening, remaining).session;
    const answer = queryResponseEligibility(state, state.window!, effect, catalog, { player: 'opponent' });
    expect(answer.kind).toBe(third ? 'undecidable' : 'can');
    if (answer.kind === 'can') expect(answer.facts.clauses).toMatchObject([{ operations: [{ card: { instanceId: drawId } }] }]);
  }
});

it.each([false, true])('marks a disjunctive hand condition only with a provable payment, third name=%s', third => {
  const effect = disjunctiveResponse(true);
  const remaining = third ? [...names, 90002] : names;
  for (const index of remaining.keys()) {
    const editor = observeDraw(effect, index, 'self', [90006, 90008, 90006, 90008, 90004], remaining, 4);
    const { state, catalog } = editor.session;
    const result = queryResponseEligibility(state, state.window!, effect, catalog, { player: 'opponent' });
    const points = valueOf(listWarnedResponsePoints(editor.book, editor.ref, [effect.konamiId], catalog));
    expect(points).toMatchObject([{ marked: !third, cards: [{ kind: third ? 'undecidable' : 'can' }] }]);
    if (third) expect(result.kind).toBe('undecidable');
    else expect(result).toMatchObject({ kind: 'can', facts: { clauses: [{
      choices: [{ cards: [drawId], fromHand: ['self'], fromDeck: [null] }],
      operations: [{ card: { instanceId: drawId, location: { zone: 'hand', player: 'self' } } }],
    }] } });
  }
});

it('requires the recorded board to accept the discard after proving both possible identities', () => {
  const effect = definition([otherDiscard], { timing, konamiId: 90007 });
  const session = withEffects(scene(opening, names), effect);
  const candidates = session.opening.remaining.main.map(card => card.instanceId);
  const editor = complete(fromSession(session), manual(session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates }] }]));
  const board = restrictDiscard(editor.session.state, [[90006], [90008]]);
  const answer = queryResponseEligibility(board, board.window!, effect, session.catalog, { player: 'opponent' });
  expect(answer).toMatchObject({ kind: 'undecidable', code: 'recorded-activation-unverified',
    missingFacts: [{ code: 'recorded-activation-unverified' }] });
});

it.each(['later target', 'movement restriction', 'activation condition', 'bound cost'] as const)(
  'proves the %s from what the responding player saw before the discard', dependency => {
    let clauses = [otherDiscard];
    if (dependency === 'later target') clauses.push(target);
    if (dependency === 'bound cost') {
      clauses = [clause('choose', { kind: 'choose' }, { choices: [selectorChoice('payment', otherHand)] }),
        clause('discard', { ...discard, selector: { ...otherHand, konamiIds: [90006] } }, { subjectChoice: 'payment' })];
    }
    const effect = definition(clauses, { timing, konamiId: 90007, conditions: dependency === 'activation condition'
      ? [{ kind: 'present', minimum: 1, selector: { ...otherHand, konamiIds: [90006] } }] : [] });
    function query(index: number, viewer: Player) {
      const editor = observeDraw(effect, index, viewer);
      const { catalog, state } = editor.session;
      const board = dependency === 'movement restriction' ? restrictDiscard(state, [[90006]]) : state;
      const before = structuredClone(board);
      const result = queryResponseEligibility(board, board.window!, reference(effect), catalog, { player: 'opponent' });
      expect(board).toEqual(before);
      if (dependency === 'later target') {
        const points = valueOf(listWarnedResponsePoints(editor.book, editor.ref, [effect.konamiId], catalog));
        expect(points).toMatchObject([{ marked: result.kind === 'can', cards: [{ kind: result.kind }] }]);
      }
      return result;
    }
    const unseenA = query(0, 'self'), unseenB = query(1, 'self');
    expect(unseenA.kind).toBe('undecidable');
    expect(unseenB).toMatchObject({ kind: unseenA.kind, code: unseenA.code, reason: unseenA.reason,
      missingFacts: unseenA.missingFacts });
    if (dependency !== 'activation condition') {
      expect(unseenA.missingFacts).toContainEqual(expect.objectContaining({ detail: drawId, factKey: 'konamiIds' }));
    }
    expect(query(0, 'opponent').kind).toBe('can');
    expect(query(1, 'opponent').kind).not.toBe('can');
  });

it('permits a blind discard when its identity does not affect activation', () => {
  const effect = definition([otherDiscard], { timing, konamiId: 90007 });
  for (const index of [0, 1]) {
    const { state, catalog } = observeDraw(effect, index, 'self').session;
    const answer = queryResponseEligibility(state, state.window!, effect, catalog, { player: 'opponent' });
    expect(answer).toMatchObject({ kind: 'can', facts: { clauses: [{ operations: [{ card: { instanceId: drawId } }] }] } });
  }
});

it('checks a submitted target against what the player knew before disclosing the payment [V83.hiddenPaymentBinding.checkHiddenPaymentBinding.failUnknownFact.S3b9afc7575a236ec]', () => {
  const effect = definition([otherDiscard, target], { timing, konamiId: 90007 });
  for (const [index, viewer] of [[0, 'self'], [1, 'self'], [0, 'opponent']] as const) {
    const { session } = observeDraw(effect, index, viewer);
    const source = { instanceId: 'instance:reply', location: { zone: 'hand', player: 'opponent' },
      owner: 'opponent', identity: { kind: 'known', konamiId: effect.konamiId } } as const;
    const state = { ...session.state };
    introduceHandCard(state, source);
    const snapshot = structuredClone(state);
    const node = activation(state, 'know-payment', source, 'opponent');
    const pin = reference(effect);
    const executable = { ...node, versions: { ...node.versions, definitions: [pin] },
      lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: pin } },
      clauses: [outcome('discard', 'activation', { kind: 'move', reason: 'discard', cause: 'cost',
        card: { instanceId: drawId, location: { zone: 'hand', player: 'self' } },
        to: { zone: 'graveyard', player: 'self' } }),
      { ...outcome('target', 'activation'), choices: [
        { kind: 'targets', choiceKey: 'chosen', cards: [drawId] } as const,
      ] }] };
    const result = applyNode(state, executable, session.catalog);
    const rechecked = evaluateNode(state, executable, session.catalog, 'rejudge',
      undefined, undefined, () => undefined);
    const answer = queryResponseEligibility(state, state.window!, pin, session.catalog,
      { player: 'opponent', source });
    const draftSession = { ...session, state };
    const draft = inspectAction(draftSession, { kind: 'activation', source: source.instanceId,
      actor: 'opponent' }, prompt => {
      if (prompt.kind === 'operand' || prompt.kind === 'targets') {
        const candidate = prompt.candidates.find(row => row.card?.instanceId === drawId);
        return select(candidate?.id ?? drawId);
      }
    });
    const committed = commitMoveDraft(draftSession, draft.draft);
    if (viewer === 'opponent') {
      expect(answer.kind).toBe('can');
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(committed).toMatchObject({ kind: 'complete' });
    } else {
      expect(answer.kind).toBe('undecidable');
      expect(result).toMatchObject({ ok: false, status: '情報不足',
        diagnostic: { code: 'selector-fact-unknown', factKey: 'conditionCards' } });
      expect(committed.kind).toBe('refusal');
      if (index === 0) {
        expect(rechecked).toMatchObject({ ok: false, status: '情報不足',
          diagnostic: { factKey: 'conditionCards' } });
      }
    }
    expect(state).toEqual(snapshot);
  }
});

it('keeps a privately identified payment unverified when the actor has only layout bounds', () => {
  const effect = definition([otherDiscard, target], { timing, konamiId: 90007 });
  for (const index of [0, 1]) {
    const { state, catalog } = observeDraw(effect, index, 'self').session;
    const limited = { ...state, limitedViews: ['opponent'] as const, layouts: { ...state.layouts!, opponent: [] } };
    const result = queryResponseEligibility(limited, limited.window!, effect, catalog, { player: 'opponent' });
    expect(result).toMatchObject({ kind: 'undecidable', missingFacts: [expect.anything()] });
  }
});

it.each([true, false])('keeps an unconditional LP refusal out of the fork groups, source first=%s', sourceFirst => {
  const anyCost = clause('any', { ...discard, selector: hand });
  const sourceCost = clause('source', { ...discard, selector: { ...hand, relation: 'effectSource' } });
  const ordered = sourceFirst ? [sourceCost, anyCost] : [anyCost, sourceCost];
  const effect = definition([...ordered, clause('pay', { kind: 'payLifePoints', amount: 8000 })], { timing });
  for (const remaining of [7900, 8000]) {
    const initial = withEffects(scene(), effect);
    const editor = complete(fromSession(initial), manual(initial, [
      { kind: 'draw', player: 'opponent', results: [{ kind: 'unknown', resultId: drawId, candidates: [] }] },
      ...(remaining === 7900 ? [{ ...pay, player: 'opponent' } as const] : []),
    ]));
    const { state, catalog } = editor.session;
    const answer = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: 'opponent' });
    const [point] = valueOf(listWarnedResponsePoints(editor.book, editor.ref, [], catalog));
    const fork = valueOf(startWindowForkDraft(editor, point, []));
    const groups = question(fork.editor.session, fork.draft).cardGroups!;
    if (remaining === 7900) {
      expect(answer).toMatchObject({ kind: 'cannot', code: 'life-point-payment-invalid', missingFacts: [] });
      expect(groups.flatMap(group => group.candidates.map(row => row.konamiId))).not.toContain(effect.konamiId);
    } else {
      expect(answer.kind).toBe('can');
      expect(groups.find(group => group.label === '定義のある誘発')?.candidates.map(row => row.konamiId))
        .toContain(effect.konamiId);
    }
  }
});

it('distinguishes an unverified target from a target that cannot pay the same-clause discard', () => {
  const named = { ...hand, konamiIds: [90006] };
  for (const hasTarget of [false, true]) {
    const choice = selectorChoice('chosen', hasTarget ? hand : named);
    const effect = definition([clause('cost', { ...discard, selector: named },
      { choices: [{ ...choice, kind: 'targets' }] })], { timing, konamiId: 90007 });
    const initial = withEffects(scene(), effect);
    const { state, catalog } = complete(fromSession(initial), manual(initial, [pay])).session;
    const result = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: 'opponent' });
    const code = hasTarget ? 'activation-cost-unverified' : 'activation-target-unknown';
    expect(result).toMatchObject({ kind: 'undecidable', code, missingFacts: [{ code, clauseKey: 'cost' }] });
  }
});
