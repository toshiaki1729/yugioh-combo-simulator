import { expect, it } from 'vitest';
import {
  applyNode, decodeCatalog, decodeGameState, forkBranch, projectLanding, replayBranch,
  type Branch, type BranchPremise, type ClauseOutcome, type GameState, type ExecutableNode,
} from '../../src/core';
import catalogData from './helpers/bindingCatalog.json';
import { readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { activation, chainId, clause, commit, effect, pass, step } from './helpers/historyNodes';
import { partialDeck, spellTrap, start } from './helpers/openingDecks';
import { graveyard, hand, monster, move, specify, summon } from './helpers/reducerBoards';

const catalog = valueOf(decodeCatalog(catalogData));

function open() {
  const request = specify([{ kind: 'card', konamiId: effect.konamiId }, { kind: 'unregistered' },
    { kind: 'entry', entryIndex: 1 }, { kind: 'entry', entryIndex: 1 }, { kind: 'unregistered' }]);
  return start(partialDeck, { ...request, hand: request.hand.map((card, i) =>
    i === 3 ? { ...card, use: 'reserved' } : card) });
}

function activate(state: GameState, effectKey = effect.effectKey, cost = 2) {
  const base = activation(state, 'start', state.cards[0]);
  const ref = { ...effect, effectKey };
  const paid = clause('discard', 'activation', move(state.cards[cost], graveyard, 'discard', 'cost'));
  return { ...base, lifecycle: { ...base.lifecycle, link: { ...base.lifecycle.link, effect: ref } },
    versions: { ...base.versions, definitions: [ref] }, clauses: [paid] };
}

function expectIssue(state: GameState, node: ExecutableNode, code: string, status = 'ルール上不可能') {
  const before = structuredClone(state);
  const result = applyNode(state, node, catalog);
  expect(result).toMatchObject({ ok: false, status, diagnostic: { code, nodeId: node.id },
    judgment: { origin: 'recomputed', status } });
  if (result.ok) throw new Error('Expected a diagnostic');
  expect(result.diagnostic.reason).toMatch(/[ぁ-ん]/u);
  expect(state).toEqual(before);
  return result.diagnostic;
}

it('binds mandatory costs exactly once in their phase and rejects an unpaid activation', () => {
  const { state } = open();
  const node = activate(state);
  const [paid] = node.clauses;
  expect(commit(state, node, catalog).value.cards[2].location).toEqual(graveyard);
  for (const [clauses, code] of [
    [[], 'clause-missing'], [[paid, paid], 'clause-repeated'],
    [[{ ...paid, clauseKey: 'other' }], 'clause-unbound'],
    [[{ ...paid, phase: 'resolution' }], 'clause-phase-invalid'],
    [[{ ...paid, operations: [] }], 'clause-quantity-invalid'],
    [[{ ...paid, operations: [], status: 'skipped', code: 'omitted', reason: 'Unpaid.' }], 'clause-outcome-invalid'],
  ] as const) expectIssue(state, { ...node, clauses }, code);
});

it('rejects a wrong selector zone, quantity and operation kind with a clause diagnostic', () => {
  const { state } = open();
  const node = activate(state);
  const wrongZone = state.cards.find(card => card.location.zone === 'deck')!;
  const [paid] = node.clauses;
  for (const [operations, code, status] of [
    [[move(wrongZone, graveyard, 'discard', 'cost')], 'selector-mismatch', '条件を満たさない'],
    [[...paid.operations, ...paid.operations], 'clause-quantity-invalid', 'ルール上不可能'],
    [[{ kind: 'payLifePoints', player: 'self', amount: 500 }], 'clause-operation-invalid', 'ルール上不可能'],
  ] as const) {
    expect(expectIssue(state, { ...node, clauses: [{ ...paid, operations }] }, code, status).clauseKey).toBe('discard');
  }
});

it('prioritizes a known violation over an unevaluated activation condition', () => {
  const { state } = open();
  expectIssue(state, activate(state, 'test', 0), 'selector-mismatch', '条件を満たさない');
  const end = { ...state, phase: 'end' as const };
  expectIssue(end, activate(end), 'effect-timing-invalid', '条件を満たさない');
});

it('names the missing card type for an unknown spell or trap cost', () => {
  const { state } = open();
  const issue = expectIssue(state, activate(state, 'test', 1), 'selector-fact-unknown', '情報不足');
  expect(issue.reason).toContain('カードの種類');
  expect(issue.detail).toBe(state.cards[1].instanceId);
  expect(issue.reason).not.toContain(state.cards[1].instanceId);
});

it('returns an unsupported judgment for an unevaluated predicate after checking the known cost', () => {
  const { state } = open();
  const result = commit(state, activate(state), catalog);
  expect(result.value.cards[2].location).toEqual(graveyard);
  expect(result.judgment).toMatchObject({ status: '自動判定未対応', origin: 'recomputed', scope: 'condition' });
});

it('keeps the archived judgment separate from the recomputed clause judgment on JSON replay', () => {
  const { state, opening } = open();
  const input = activate(state, 'any-cost', 1);
  const node = { ...input, versions: { ...input.versions, evaluator: '6' } };
  const saved = saveNode(node);
  const original = structuredClone(saved.historical.judgment);
  const branch: Branch = { id: 'branch:cost', revision: '1', tip: node.id, context: partialDeck.context,
    openingId: opening.id, fork: null, criticalWindows: [], memo: [] };
  const read = readSaved(writeArchive(branch, { decks: [partialDeck], openings: [opening],
    nodes: [saved], evidence: catalog.evidence }));
  const replay = valueOf(replayBranch(read, branch, catalog));
  expect(replay.state.cards[1].location).toEqual(graveyard);
  expect(replay.judgments).toMatchObject([{ origin: 'recomputed', scope: 'clause', status: '合法' }]);
  expect(valueOf(read.nodes[0].historical).judgment).toEqual(original);
  expect(original.origin).toBe('recorded');
});

it('refuses a reserved hand cost and accepts an available anonymous spell or trap', () => {
  const { state } = open();
  expectIssue(state, activate(state, 'test', 3), 'reserved-hand-cost', '条件を満たさない');
  const reservedUnknown = { ...state, reserved: [state.cards[1].instanceId] };
  expectIssue(reservedUnknown, activate(reservedUnknown, 'test', 1), 'reserved-hand-cost', '条件を満たさない');
  expect(commit(state, activate(state), catalog).value.cards[2].location).toEqual(graveyard);
});

it('replays a sourced attribute assumption only on its branch and lists it at that landing', () => {
  const { state, opening } = open();
  const root = step(state, 'node:root', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:root' } });
  const waiting = commit(state, root, catalog).value;
  const decline = step(waiting, 'node:pass-root', { kind: 'pass', window: waiting.window! }, { actor: 'opponent' });
  const parent = commit(waiting, decline, catalog).value;
  const node = activate(parent, 'test', 1);
  const premise: BranchPremise = { kind: 'assumeAttributes', instanceId: parent.cards[1].instanceId,
    attributes: spellTrap, assumptions: ['Assume this slot is a spell or trap.'], evidenceIds: ['example'] };
  const assumed = { ...node, premises: [premise] };
  const branch: Branch = { id: 'branch:cost', revision: '1', tip: assumed.id, context: partialDeck.context,
    openingId: opening.id, fork: null, criticalWindows: [], memo: [] };
  const read = readSaved(writeArchive(branch, { decks: [partialDeck], openings: [opening],
    nodes: [saveNode(root), saveNode(decline), saveNode(assumed)], evidence: catalog.evidence }));
  const route = valueOf(replayBranch(read, branch, { ...catalog, evidence: [] }));
  expect(route.state.cards[1]).toMatchObject({ location: graveyard, identity: { kind: 'anonymous', attributes: spellTrap } });
  expect(projectLanding(route, branch, catalog).unresolved).toEqual(premise.assumptions);
  const sibling = valueOf(forkBranch(read, branch, { id: 'branch:other', revision: '1' },
    { kind: 'window', nodeId: root.id, windowId: 'window:root' }, catalog));
  expect(projectLanding(sibling, branch, catalog).unresolved).toEqual([]);
  expectIssue(commit(sibling.state, decline, catalog).value, node, 'selector-fact-unknown', '情報不足');
  const withoutNote = { ...premise, assumptions: [] };
  const minimal = commit(parent, { ...node, premises: [withoutNote] }, catalog);
  expect(minimal.value.assumptions[0]).toContain('魔法・罠');
  for (const invalid of [{ ...premise, evidenceIds: ['absent'] }, { ...premise, instanceId: parent.cards[2].instanceId,
    attributes: { kinds: ['monster'] as const } }]) {
    expectIssue(parent, { ...node, premises: [invalid] }, 'assumption-invalid');
  }
});

it('accepts either resolution choice and rejects both destinations or a substituted monster', () => {
  const { state } = open();
  const start = { ...activate(state, 'recruit'), clauses: [] };
  const waiting = pass(commit(state, start, catalog).value);
  const card = waiting.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === effect.konamiId)!;
  const add = clause('add', 'resolution', move(card, hand, 'addToHand', 'effect'));
  const field = clause('summon', 'resolution', summon(card, monster(card), 'special'));
  const skip = (outcome: ClauseOutcome): ClauseOutcome => ({ ...outcome, status: 'skipped',
    code: 'other-option', reason: 'The other option was chosen.', operations: [], choices: [] });
  for (const optionKey of ['hand', 'field']) {
    const select = { ...clause('select', 'resolution'), choices: [
      { kind: 'option' as const, choiceKey: 'destination', optionKey },
      { kind: 'cards' as const, choiceKey: 'monster', cards: [card.instanceId] }] };
    const node = step(waiting, 'node:place', { kind: 'resolve', chainId, linkId: 'link:start' },
      { clauses: [select, optionKey === 'hand' ? add : skip(add), optionKey === 'field' ? field : skip(field)] });
    const result = commit(waiting, node, catalog);
    expect(result.value.cards.find(entry => entry.instanceId === card.instanceId)?.location.zone)
      .toBe(optionKey === 'field' ? 'monster' : 'hand');
    expectIssue(waiting, { ...node, clauses: [select, add, field] }, 'clause-outcome-invalid');
    const changed = { ...select, choices: [select.choices[0], { kind: 'cards' as const, choiceKey: 'monster', cards: [] }] };
    expectIssue(waiting, { ...node, clauses: [changed, ...node.clauses.slice(1)] }, 'clause-quantity-invalid');
    const other = waiting.cards.find(entry => entry.location.zone === 'deck' && entry.instanceId !== card.instanceId)!;
    const substituted = clause('add', 'resolution', move(other, hand, 'addToHand', 'effect'));
    if (optionKey === 'hand') expectIssue(waiting, { ...node, clauses: [select, substituted, skip(field)] }, 'clause-choice-invalid');
  }
});

it('binds a redirected cost to its original destination while leaving the continuous effect unverified', () => {
  const replacement = { ...catalogData.cards[0].effects[1], effectKey: 'replacement',
    timing: { phases: ['main1'], opportunity: 'continuous' }, clauses: [],
    discardReplacement: { to: 'banished', face: 'up', evidenceId: 'example' } };
  const revised = valueOf(decodeCatalog({ ...catalogData, cards: catalogData.cards.map(card =>
    ({ ...card, effects: [...card.effects, replacement] })) }));
  const { state } = open();
  const node = activate(state, 'any-cost', 1);
  const op = { ...move(state.cards[1], { zone: 'banished', player: 'self', face: 'up' } as const, 'discard', 'cost'),
    replacedBy: { cause: 'effect' as const, effect: { ...effect, effectKey: 'replacement' }, evidenceId: 'example' } };
  const paid = { ...node, clauses: [clause('discard', 'activation', op)] };
  expect(commit(state, paid, revised)).toMatchObject({ value: { chain: { links: [{ status: 'pending' }] } },
    judgment: { origin: 'recomputed', status: '自動判定未対応', evidenceIds: ['example'],
      finding: { code: 'replacement-not-evaluated', clauseKey: 'discard', path: ['clauses', 0, 'operations', 0] } } });
});

it('keeps activation choices and prerequisites on the same link through state decoding', () => {
  const definition = catalogData.cards[0].effects[2];
  const [selection, ...placements] = definition.clauses;
  const revised = valueOf(decodeCatalog({ ...catalogData, cards: [{ ...catalogData.cards[0], effects: [
    { ...definition, clauses: [{ ...selection, phase: 'activation' },
      ...placements.map(entry => ({ ...entry, requiresApplied: selection.key }))] }] }] }));
  const { state } = open();
  const node = activate(state, 'recruit');
  const card = state.cards.find(entry => entry.location.zone === 'deck' && entry.identity.kind === 'known'
    && entry.identity.konamiId === effect.konamiId)!;
  const chosen = { ...clause('select', 'activation'), choices: [
    { kind: 'option' as const, choiceKey: 'destination', optionKey: 'hand' },
    { kind: 'cards' as const, choiceKey: 'monster', cards: [card.instanceId] }] };
  const waiting = pass(commit(state, { ...node, clauses: [chosen] }, revised).value);
  const restored = valueOf(decodeGameState(JSON.parse(JSON.stringify(waiting))));
  const added = clause('add', 'resolution', move(card, hand, 'addToHand', 'effect'));
  const skipped: ClauseOutcome = { ...clause('summon', 'resolution'), status: 'skipped',
    code: 'other-option', reason: 'Chose the hand.' };
  const placed = step(restored, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id },
    { clauses: [added, skipped] });
  expect(commit(restored, placed, revised).value.cards.find(entry => entry.instanceId === card.instanceId)?.location)
    .toEqual(hand);
});

it('refuses monster-only attributes on an assumed spell or trap before paying a cost', () => {
  const { state } = open();
  const node = activate(state, 'test', 1);
  const premise: BranchPremise = { kind: 'assumeAttributes', instanceId: state.cards[1].instanceId,
    evidenceIds: ['example'], assumptions: [], attributes: { kinds: ['spell'], monsterTypes: ['xyz'] } };
  expectIssue(state, { ...node, premises: [premise] }, 'assumption-invalid');
  const first = { ...premise, attributes: { kinds: ['spell'] as const } };
  expectIssue(state, { ...node, premises: [first, { ...premise, attributes: { rank: 4 } }] }, 'assumption-invalid');
});
