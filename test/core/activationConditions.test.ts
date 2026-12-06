import { expect, it } from 'vitest';
import { applyNode, checkActivationConditions, type Condition, type GameState,
  type Selector } from '../../src/core';
import { evaluateNode } from '../../src/core/history/applyNode';
import { cost, scene } from './helpers/bindingScene';
import { activation, clause, response, step } from './helpers/historyNodes';
import { apply, graveyard, monster, move, openBoard, specify, summon } from './helpers/reducerBoards';
import { partialDeck, start } from './helpers/openingDecks';
import { valueOf } from './helpers/branchRoute';

const hand: Selector = { side: 'actor', zones: ['hand'], relation: 'effectSource' };
const present = (selector: Selector, minimum = 1): Condition => ({ kind: 'present', selector, minimum });
const missing = present({ ...hand, zones: ['graveyard'] });
const uncertain: Condition = { kind: 'unsupported', sourceText: 'Test condition', evidenceId: 'example' };

function assess(conditions: Condition[], board?: GameState, evaluator = '7') {
  const { state, catalog } = scene([], { conditions });
  const before = board ?? state;
  const source = before.cards[0];
  const node = activation(before, 'test', source);
  const effect = catalog.cards.find(card => card.konamiId === node.lifecycle.link.effect.konamiId)!.effects[0];
  const query = checkActivationConditions(before, catalog, effect, 'self', source, null, { evaluator });
  const applied = applyNode(before, { ...node, versions: { ...node.versions, evaluator } }, catalog);
  return { query, applied };
}

it('refuses a graveyard effect on the field and verifies it in the graveyard', () => {
  const { state } = scene([]);
  const card = state.cards[0];
  const field = apply(state, summon(card, monster(card), 'special'));
  const refused = assess([missing], field);
  expect(refused.query).toMatchObject({ kind: 'disproved', finding: { code: 'activation-condition-unmet' } });
  expect(refused.applied).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { reason: expect.stringContaining('墓地に存在しないため、この効果は発動できません。') } });
  const accepted = assess([missing], apply(field, move(field.cards[0], graveyard, 'send', 'effect')));
  expect(accepted.query).toEqual({ kind: 'satisfied' });
  expect(accepted.applied).toMatchObject({ ok: true, judgment: { status: '合法',
    finding: { code: 'binding-complete' } } });
});

it('uses location wording only for a source zone or face mismatch', () => {
  const { state } = scene([]);
  const card = state.cards[0];
  const field = apply(state, summon(card, monster(card), 'special'));
  const selector: Selector = { ...hand, zones: ['monster', 'extraMonster'], face: 'up' };
  const message = (selector: Selector, state: GameState) => {
    const { applied } = assess([present(selector)], state);
    if (applied.ok) throw Error('Expected refusal');
    expect(applied.diagnostic.code).toBe('activation-condition-unmet');
    return applied.diagnostic.reason;
  };
  expect(message(selector, state)).toContain('モンスターゾーンかエクストラモンスターゾーンに表側表示で存在しないため');
  expect(message({ ...selector, attributes: { kinds: ['trap'] } }, field)).toContain('発動条件を満たしていないため');
  expect(message({ ...selector, face: 'down' }, field)).toContain('裏側表示で存在しないため');
  const down = { ...field, cards: field.cards.map((row, i) => i ? row : { ...row,
    location: { ...monster(card), face: 'down' as const, position: 'defense' as const } }) };
  expect(message(selector, down)).toContain('表側表示で存在しないため');
});

it.each([
  ['absent', { kind: 'absent', selector: hand }, 'disproved'],
  ['all(false, unknown)', { kind: 'all', conditions: [missing, uncertain] }, 'disproved'],
  ['any(false, unknown)', { kind: 'any', conditions: [missing, uncertain] }, 'undecidable'],
  ['any(unknown, true)', { kind: 'any', conditions: [uncertain, present(hand)] }, 'satisfied'],
] as const)('combines %s on the pre-cost board', (_label, condition, verdict) => {
  const { query, applied } = assess([condition]);
  expect(query.kind).toBe(verdict);
  expect(applied.ok).toBe(verdict !== 'disproved');
});

it.each([
  ['missing level', present({ ...hand, attributes: { level: 4 } }), '情報不足', 'selector-fact-unknown'],
  ['unselected name', present({ ...hand, zones: ['graveyard'], relation: 'declaredName' }), '情報不足', 'selector-fact-unknown'],
  ['summoned', { kind: 'summoned', methods: ['normal'], selector: hand }, '自動判定未対応', 'activation-not-evaluated'],
  ['respondsTo', { kind: 'respondsTo', operations: ['draw'] }, '自動判定未対応', 'activation-not-evaluated'],
  ['unsupported', uncertain, '自動判定未対応', 'activation-not-evaluated'],
] as const)('records %s as a non-blocking condition finding', (_label, condition, status, code) => {
  const { query, applied } = assess([condition]);
  expect(query).toMatchObject({ kind: 'undecidable', status, finding: { code } });
  expect(applied).toMatchObject({ ok: true, judgment: { status, scope: 'condition', finding: { code } } });
});

it('uses only the opposing hand recorded on the branch for evaluator 7', () => {
  const condition = present({ side: 'other', zones: ['hand'] });
  expect(assess([condition]).query.kind).toBe('disproved');
  expect(assess([condition], undefined, '6').query).toMatchObject({
    kind: 'undecidable', finding: { code: 'activation-zone-unknown' },
  });
});

it('counts confirmed and possible matches in a partially registered deck', () => {
  const board = start({ ...partialDeck, mainTotal: 7 }, specify([{ kind: 'card', konamiId: 90001 },
    { kind: 'entry', entryIndex: 1 }, { kind: 'entry', entryIndex: 1 },
    { kind: 'card', konamiId: 90002 }, { kind: 'unregistered' }])).state;
  expect(board.cards.filter(row => row.location.zone === 'deck').map(row => row.identity.kind).sort())
    .toEqual(['anonymous', 'known']);
  const deck: Selector = { side: 'actor', zones: ['deck'], konamiIds: [90001] };
  for (const condition of [present(deck, 2), present({ ...deck, konamiIds: [98765] })]) {
    expect(assess([condition], board).applied).toMatchObject({ ok: true, judgment: { status: '情報不足' } });
  }
  expect(assess([present(deck)], board).query.kind).toBe('satisfied');
});

it('checks a known deck and mixed known zones after the last deck copy leaves', () => {
  const board = openBoard();
  const card = board.cards.find(row => row.location.zone === 'deck' && row.identity.kind === 'known'
    && row.identity.konamiId === 90001)!;
  const selector: Selector = { zones: ['deck'], side: 'actor', konamiIds: [90001] };
  const absent: Condition = { kind: 'absent', selector };
  expect(assess([absent], board).applied).toMatchObject({ ok: false, status: '条件を満たさない' });
  const left = apply(board, move(card, graveyard, 'send', 'effect'));
  expect(assess([present(selector)], left).applied).toMatchObject({ ok: false,
    diagnostic: { code: 'activation-condition-unmet' } });
  expect(assess([absent], left).applied).toMatchObject({ ok: true, judgment: { status: '合法' } });
  for (const condition of [present(selector, 2), present({ ...selector, side: 'either' }),
    present({ ...selector, attributes: { level: 4 } })]) {
    expect(assess([condition], left).query.kind).toBe('disproved');
    expect(assess([condition], left, '6').query.kind).toBe('undecidable');
  }
  expect(assess([present({ ...selector, zones: ['deck', 'hand'] })], left).query.kind)
    .toBe('satisfied');
});

it('evaluates a same-node opponent premise after introduction and before the discard', () => {
  const discard = { ...cost, key: 'cost', action: { kind: 'move', selector: hand,
    cause: 'cost', reason: 'discard', to: 'graveyard' } };
  const { state, catalog } = scene([discard], { conditions: [present(hand)] });
  const record = response(state, 'from-hand');
  const premises = record.premises.map(({ requiredConditions, ...premise }) => premise);
  const result = applyNode(state, { ...record, premises }, catalog);
  expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
  if (result.ok) expect(result.value.cards.at(-1)?.location).toEqual({ zone: 'graveyard', player: 'opponent' });
});

it('checks an operation-only declaration before its cost on commit and rejudge', () => {
  const discard = { ...cost, key: 'cost', action: { kind: 'move', selector: hand,
    cause: 'cost', reason: 'discard', to: 'graveyard' } };
  const declare = { ...cost, key: 'declare', action: { kind: 'declareName' } };
  const selector: Selector = { side: 'actor', zones: ['graveyard'], relation: 'declaredName' };
  const { state, node, catalog } = scene([discard, declare], { conditions: [present(selector)] });
  const source = state.cards[0];
  if (source.identity.kind !== 'known') throw Error('Expected a named source');
  const record = { ...node, versions: { ...node.versions, evaluator: '4' }, clauses: [
    clause('cost', 'activation', move(source, graveyard, 'discard', 'cost')),
    clause('declare', 'activation', { kind: 'declareName', konamiId: source.identity.konamiId,
      historyKey: 'synthetic', player: 'self' })] };
  const old = applyNode(state, record, catalog, 'replay');
  expect(old).toMatchObject({ ok: true });
  if (old.ok) expect(old.value.cards.find(card => card.instanceId === source.instanceId)?.location)
    .toEqual(graveyard);
  for (const intent of ['commit', 'rejudge'] as const) {
    expect(evaluateNode(state, record, catalog, intent)).toMatchObject({ ok: false,
      status: '条件を満たさない', diagnostic: { code: 'activation-condition-unmet' } });
  }
});

it('checks triggerSource against the preceding link and itsMaterial against the activating holder', () => {
  const { state, catalog, node } = scene([]);
  const first = valueOf(applyNode(state, node, catalog));
  const next = activation(first, 'second', first.cards[1]);
  const conditions = [present({ side: 'actor', zones: ['hand'], relation: 'triggerSource' })];
  const responsive = scene([], { conditions, timing: { phases: ['main1'], opportunity: 'response' } }).catalog;
  expect(applyNode(first, next, responsive)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(assess(conditions).query.kind).toBe('disproved');
  const host = state.cards[0], material = state.cards[1];
  const placed = monster(host);
  const board = { ...state, cards: state.cards.map(card => {
    if (card === host) return { ...card, location: placed };
    if (card === material) return { ...card, location: { zone: 'material' as const,
      host: { instanceId: host.instanceId, occurrenceId: placed.occurrenceId } } };
    return card;
  }) };
  const attached = present({ side: 'actor', zones: ['material'], relation: 'itsMaterial' });
  expect(assess([attached], board).query.kind).toBe('satisfied');
  expect(assess([attached], state).query.kind).toBe('disproved');
});

it('keeps unchecked targets and unconfirmed trigger timing out of fully verified judgments', () => {
  const choose = { ...cost, key: 'target', action: { kind: 'choose' }, choices: [
    { key: 'selected', kind: 'targets', selector: hand, minimum: 1, maximum: 1 }] };
  const { state, catalog, node } = scene([choose], { conditions: [present(hand)] });
  const targets = { ...clause('target', 'activation'), choices: [
    { kind: 'targets' as const, choiceKey: 'selected', cards: [state.cards[0].instanceId] }] };
  const legacy = { ...node, versions: { ...node.versions, evaluator: '5' }, clauses: [targets] };
  expect(applyNode(state, legacy, catalog, 'replay')).toMatchObject({
    ok: true, judgment: { status: '自動判定未対応' } });
  const trigger = scene([], { conditions: [present(hand)], timing: { phases: ['main1'], opportunity: 'trigger' } });
  const opens = { kind: 'afterProcedure', id: 'window:procedure' } as const;
  const board = valueOf(applyNode(state, step(state, 'node:procedure', { kind: 'procedure', opens }), catalog));
  expect(applyNode(board, activation(board, 'trigger', board.cards[0]), trigger.catalog)).toMatchObject({
    ok: true, judgment: { status: '自動判定未対応' } });
});
