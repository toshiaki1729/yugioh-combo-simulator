import { expect, it, vi } from 'vitest';
import { applyOperations, branchKey, queryResponseEligibility, readArchive, replayBranch, type InstanceId } from '../../src/core';
import * as nodes from '../../src/core/history/applyNode';
import * as selections from '../../src/core/state/hiddenSelectionCandidates';
import { answerMoveDraft, compareBookBranch, getBookArchive, getBookRevision, listWarnedResponsePoints,
  recordBookLanding, startWindowForkDraft, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, definition, drive, hand, question, reference, select, selectorChoice, withEffects } from './draftScene';
import { scene } from './scene';
import { complete, fromSession, manual, pay } from './selectionScene';

const selector = { ...hand, konamiIds: [90006] };
const mixed = { ...hand, zones: ['hand', 'deck'] as const };
const discard = { kind: 'move', reason: 'discard', cause: 'cost', selector, to: 'graveyard' } as const;
const timing = { opportunity: 'response', phases: ['main1'] } as const;
const unbound = definition([clause('cost', discard)], { timing, konamiId: 90006 });
const targeted = definition([clause('cost', discard, {
  choices: [{ ...selectorChoice('chosen', mixed), kind: 'targets' }] })], { timing });

function reservedOpening(index: number) {
  const initial = withEffects(scene([90006, 90006, 90001, 90003, 90004], [90008, 90002], [index]), unbound);
  return complete(fromSession(initial), { ...manual(initial, [pay]), request: {
    kind: 'manualProcedure', source: initial.opening.hand[2].card.instanceId } });
}

function unknownDraws(count: number) {
  const initial = withEffects(scene(undefined, [90006, 90006, 90008]), targeted);
  const candidates = initial.opening.remaining.main.map(row => row.instanceId);
  return complete(fromSession(initial), manual(initial, [{ kind: 'draw', player: 'self',
    results: Array.from({ length: count }, (_, i) => ({ kind: 'unknown', candidates, resultId: `instance:draw-${i}` })) }]));
}

const located = (instanceId: InstanceId) => ({ instanceId, location: { zone: 'hand', player: 'self' } } as const);

function commitAndReplay(editor: BookEditor, effect: typeof targeted, source: InstanceId, payment: InstanceId) {
  const { session } = editor;
  const draft = drive(session, { request: { kind: 'activation', source }, answers: [] }, q => {
    if (q.kind !== 'operand' && q.kind !== 'targets') return;
    const row = q.candidates.find(item => item.card?.instanceId === payment && item.card.location.zone === 'hand');
    return select(row!.id);
  }).draft;
  const active = complete(editor, draft);
  const node = active.session.nodes.at(-1)!;
  expect(node.historical.judgment.status).toBe('合法');
  expect(node.executable).toMatchObject({ actor: 'self', premises: [], lifecycle: {
    kind: 'activate', respondsTo: session.state.window, link: { effect: reference(effect), source: located(source) } },
    clauses: [{ operations: [{ card: located(payment), reason: 'discard' }] }] });
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(active.book))))));
  expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
}

function querySelf(editor: BookEditor, effect: typeof targeted, source: InstanceId) {
  const { catalog, state } = editor.session;
  const before = structuredClone(state);
  const trials = vi.spyOn(nodes, 'applyNode');
  try {
    const answer = queryResponseEligibility(state, state.window!, reference(effect), catalog,
      { player: 'self', source: located(source) });
    expect(state).toEqual(before);
    expect(answer.facts).toMatchObject({ player: 'self', window: state.window, assumedInHand: false, effect: reference(effect) });
    for (const [board, node] of trials.mock.calls) {
      expect(board).toEqual(before);
      expect(node).toMatchObject({ actor: 'self', premises: [], processing: { mode: 'automatic' },
        lifecycle: { respondsTo: state.window, link: { effect: reference(effect), source: located(source) } } });
    }
    return { answer, trials: trials.mock.calls.length };
  } finally {
    trials.mockRestore();
  }
}

it.each([0, 1])('C10 pays an unbound discard with opening copy %i reserved', reserved => {
  const editor = reservedOpening(reserved);
  const copies = editor.session.opening.hand;
  const source = copies[1 - reserved].card.instanceId;
  commitAndReplay(editor, unbound, source, source);
  const { answer, trials } = querySelf(editor, unbound, source);
  expect(answer, answer.code).toMatchObject({ kind: 'can', facts: { clauses: [{ choices: [],
    operations: [{ card: located(source), reason: 'discard' }] }] } });
  expect(trials).toBe(1);
  expect(querySelf(editor, unbound, copies[reserved].card.instanceId).answer.kind).toBe('undecidable');
});

it.each([false, true])('C11 binds an unnamed mixed target to a proven hand payment, reversed=%s', reverse => {
  const editor = unknownDraws(2);
  const source = editor.session.opening.hand[0].card.instanceId;
  const copies = editor.session.opening.remaining.main.slice(0, 2).map(card => card.instanceId);
  commitAndReplay(editor, targeted, source, copies[Number(reverse)]);
  const list = selections.listSelectionCards;
  const order = vi.spyOn(selections, 'listSelectionCards').mockImplementation((...args) =>
    reverse ? [...list(...args)].reverse() : list(...args));
  try {
    const { answer, trials } = querySelf(editor, targeted, source);
    expect(answer.kind, answer.code).toBe('can');
    if (answer.kind !== 'can') throw Error(answer.reason);
    const row = answer.facts.clauses[0];
    const payment = row.operations[0];
    if (payment.kind !== 'move') throw Error(payment.kind);
    expect(copies).toContain(payment.card.instanceId);
    expect(payment).toMatchObject({ reason: 'discard', card: located(payment.card.instanceId) });
    expect(row.choices).toMatchObject([{ kind: 'targets', cards: [payment.card.instanceId], fromHand: ['self'], fromDeck: [null] }]);
    expect(trials).toBe(1);
  } finally {
    order.mockRestore();
  }
});

it('needs actor-visible proof for a named discard after one unknown draw or a layout limit', () => {
  const editor = unknownDraws(1);
  const { session } = editor;
  const source = session.opening.hand[0].card.instanceId;
  const observe = (toPlayer: 'self' | 'opponent') => valueOf(applyOperations(session.state, [{ kind: 'reveal',
    card: located('instance:draw-0'), observedInstanceId: session.opening.remaining.main[0].instanceId, toPlayer }],
  { catalog: session.catalog, nodeId: 'node:observe' }));
  expect(querySelf(editor, targeted, source).answer).toMatchObject({ kind: 'undecidable', missingFacts: [expect.anything()] });
  expect(querySelf({ ...editor, session: { ...session, state: observe('self') } }, targeted, source).answer.kind).toBe('can');
  const other = definition([clause('discard', { ...discard, selector: { ...selector, side: 'other' } }, {
    choices: [selectorChoice('chosen', { ...mixed, side: 'other' })] })], { timing, konamiId: 90007 });
  const { catalog } = withEffects(session, other);
  const queryOpponent = (toPlayer: 'self' | 'opponent') => queryResponseEligibility(observe(toPlayer),
    session.state.window!, reference(other), catalog, { player: 'opponent' });
  expect(queryOpponent('self')).toMatchObject({ kind: 'undecidable', missingFacts: [expect.anything()] });
  expect(queryOpponent('opponent').kind).toBe('can');
  const two = unknownDraws(2).session;
  const limitedViews = ['self'] as const;
  const limited = { ...two.state, limitedViews };
  expect(querySelf({ ...editor, session: { ...two, state: limited } }, targeted, source).answer.kind).toBe('undecidable');
  const known = reservedOpening(0);
  expect(querySelf({ ...known, session: { ...known.session, state: { ...known.session.state, limitedViews } } },
    unbound, known.session.opening.hand[1].card.instanceId).answer.kind).toBe('can');
});

it('continues after a candidate payment prevents a later fixed cost', () => {
  const fixed = { ...discard, selector: { ...hand, relation: 'effectSource' as const } };
  const effect = definition([clause('any', { ...discard, selector: hand }), clause('source', fixed)], { timing });
  const start = withEffects(scene(), effect);
  const editor = complete(fromSession(start), manual(start, [pay]));
  const source = start.opening.hand[0].card.instanceId;
  const { answer } = querySelf(editor, effect, source);
  expect(answer).toMatchObject({ kind: 'can', facts: { clauses: [
    { operations: [{ card: { location: { zone: 'hand', player: 'self' } } }] },
    { operations: [{ card: located(source) }] }] } });
  if (answer.kind !== 'can') throw Error(answer.reason);
  const first = answer.facts.clauses[0].operations[0];
  if (first.kind !== 'move') throw Error(first.kind);
  expect(first.card.instanceId).not.toBe(source);
});

it('tries the next payment after a complete activation fails its destination check', () => {
  const either = { ...hand, side: 'either' } as const;
  const effect = definition([clause('discard', { ...discard, selector: either, destinationSide: 'actor' })],
    { timing, konamiId: 90007 });
  const start = withEffects(scene(), effect);
  const revealed = start.opening.hand[0].card.instanceId;
  const { session } = complete(fromSession(start), manual(start, [{ kind: 'reveal', card: located(revealed),
    toPlayer: 'opponent', observedInstanceId: revealed }]));
  const trials = vi.spyOn(nodes, 'applyNode');
  try {
    const result = queryResponseEligibility(session.state, session.state.window!, effect, session.catalog, { player: 'opponent' });
    expect(result).toMatchObject({ kind: 'can', facts: { clauses: [{ operations: [{ to: { zone: 'graveyard', player: 'opponent' } }] }] } });
    expect(trials.mock.results[0].value).toMatchObject({ ok: false });
    expect(trials.mock.results.at(-1)!.value).toMatchObject({ ok: true, judgment: { status: '合法' } });
  } finally {
    trials.mockRestore();
  }
});

it('keeps a reserved card selectable as an ordinary target', () => {
  const choose = definition([clause('pick', { kind: 'choose' }, { choices: [
    { ...selectorChoice('chosen', selector), kind: 'targets' }] })], { timing });
  const start = withEffects(scene([90006, 90001, 90002, 90003, 90004], [], [0]), choose);
  const editor = complete(fromSession(start), manual(start, [pay]));
  const result = querySelf(editor, choose, start.opening.hand[1].card.instanceId);
  expect(result.answer).toMatchObject({ kind: 'can', facts: { clauses: [{
    choices: [{ cards: [start.opening.hand[0].card.instanceId] }], operations: [] }] } });
});

it('records the proven self response and reads the earlier landing classification verbatim [C85.Consumer.FollowUps]', () => {
  const editor = reservedOpening(0);
  const landed = valueOf(recordBookLanding(editor));
  const row = valueOf(getBookRevision(landed.book, landed.ref));
  const effect = { source: located(editor.session.opening.hand[1].card.instanceId), effect: reference(unbound) };
  expect(row.landingFacts?.effects).toMatchObject([{ ...effect, status: 'proven-at-window' }]);
  const compared = valueOf(compareBookBranch(landed.book, landed.ref));
  expect(compared.followUps.after).toMatchObject({ provenEffects: [effect], unusedEffects: [] });
  const historical = structuredClone(landed.book);
  // 99ba176 でこの初手と応答時点を記録したときの分類。
  historical.revisions[branchKey(landed.ref)].landingFacts!.effects[0].status = 'unused-in-record';
  const stored = JSON.stringify(historical);
  const reopened = JSON.parse(stored);
  const old = valueOf(compareBookBranch(reopened, landed.ref));
  expect(old.followUps.after).toMatchObject({ unusedEffects: [effect], provenEffects: [] });
  expect(JSON.stringify(reopened)).toBe(stored);
});

it('marks and offers opponent discards with one introduced source and keeps an uncertain card manually reachable', () => {
  const warned = 90006, unwarned = 90001, uncertain = 90007;
  const effects = [warned, unwarned, uncertain].map(konamiId => definition([clause('discard', {
    ...discard, selector: { ...hand, konamiIds: [konamiId === uncertain ? 90008 : konamiId] } },
  { choices: [selectorChoice('chosen', mixed)] })], { timing, konamiId }));
  const start = withEffects(scene(), ...effects);
  const editor = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'opponent',
    results: [{ kind: 'unknown', resultId: 'instance:hidden-opponent', candidates: [] }] }]));
  const points = (warnings: number[]) => valueOf(listWarnedResponsePoints(editor.book, editor.ref, warnings, start.catalog));
  const [point] = points([warned]);
  expect(point).toMatchObject({ marked: true, cards: [{ konamiId: warned, kind: 'can' }] });
  expect(points([uncertain])).toMatchObject([{ marked: false, cards: [{ kind: 'undecidable' }] }]);
  const fork = valueOf(startWindowForkDraft(editor, point, [warned]));
  const { session } = fork.editor;
  const groups = question(session, fork.draft).cardGroups!;
  expect(groups.map(group => [group.label, group.candidates.map(row => row.konamiId)])).toEqual([
    ['警戒している誘発', [warned]], ['定義のある誘発', [unwarned]], ['確かめられない誘発', [uncertain]], ['名前で探す', []]]);
  const pick = (konamiId: number) => answerMoveDraft(fork.draft, { kind: 'name', konamiId });
  expect(question(session, pick(uncertain)).candidates.map(row => row.id)).toContain('manual');
  for (const effect of effects.slice(0, 2)) {
    const { state, catalog } = session;
    const before = structuredClone(state);
    const result = queryResponseEligibility(state, state.window!, reference(effect), catalog, { player: 'opponent' });
    expect(result).toMatchObject({ kind: 'can', facts: { assumedInHand: true, player: 'opponent', window: state.window } });
    if (result.kind !== 'can') throw Error(result.reason);
    const choice = result.facts.clauses[0].choices[0];
    if (!('cards' in choice)) throw Error(choice.kind);
    expect(choice.cards).toHaveLength(1);
    expect(state.cards.some(row => row.instanceId === choice.cards[0])).toBe(false);
    expect(result.facts.clauses[0].operations).toMatchObject([{ card: { instanceId: choice.cards[0],
      location: { zone: 'hand', player: 'opponent' } } }]);
    const draft = drive(session, pick(effect.konamiId), q => {
      if (q.kind !== 'cards') return;
      return select(q.candidates.find(row => row.card?.location.zone === 'hand'
        && row.card.location.player === 'opponent' && row.card.instanceId !== 'instance:hidden-opponent')!.id);
    }).draft;
    const branch = complete(fork.editor, draft);
    const node = branch.session.nodes.at(-1)!;
    expect(node.historical.judgment.status).toBe('合法');
    expect(node.executable).toMatchObject({ actor: 'opponent', lifecycle: { respondsTo: state.window,
      link: { effect: reference(effect) } }, premises: [{ kind: 'introduce', cards: [{ identity: { konamiId: effect.konamiId } }] }] });
    if (node.executable.lifecycle.kind !== 'activate') throw Error('Expected opponent activation');
    expect(node.executable.clauses[0].operations).toMatchObject([{ card: node.executable.lifecycle.link.source }]);
    const archive = valueOf(readArchive(valueOf(getBookArchive(branch.book))));
    expect(valueOf(replayBranch(archive, branch.ref, catalog)).state).toEqual(branch.session.state);
    expect(state).toEqual(before);
  }
});
