import { expect, it } from 'vitest';
import {
  applyNode, applyOperations, decodeCatalog, decodeGameState, type ClauseOutcome, type GameState,
} from '../../src/core';
import { base, cost, data, payment, scene, selector } from './helpers/bindingScene';
import { valueOf } from './helpers/branchRoute';
import { activation, chainId, clause, effect, pass, step } from './helpers/historyNodes';
import { apply, context, graveyard, monster, move, summon } from './helpers/reducerBoards';

it('preserves the selected field occurrence through JSON and refuses a returning target', () => {
  const selector = { side: 'actor', zones: ['monster'] };
  const select = { ...cost, key: 'select', action: { kind: 'choose' }, choices: [
    { kind: 'targets', key: 'target', selector, minimum: 1, maximum: 1 }] };
  const destroy = { ...cost, key: 'destroy', phase: 'resolution', subjectChoice: 'target',
    action: { kind: 'move', selector, to: 'graveyard', reason: 'destroy', cause: 'effect' } };
  const leave = { ...destroy, key: 'leave', phase: 'activation', isMandatory: false,
    subjectChoice: 'target' };
  const resummon = { ...cost, key: 'return', isMandatory: false,
    action: { kind: 'summon', method: 'special', selector: { side: 'actor', zones: ['graveyard'] } } };
  const { state, catalog: initial } = scene([select, leave, resummon, destroy]);
  const responseRef = { ...effect, effectKey: 'return' };
  const responseDefinition = { ...base, ...responseRef, timing: { phases: ['main1'], opportunity: 'response' },
    clauses: [{ ...cost, key: 'remove', phase: 'resolution', action: destroy.action },
      { ...resummon, phase: 'resolution', isMandatory: true }] };
  const catalog = valueOf(decodeCatalog({ ...initial, cards: initial.cards.map(card => card.konamiId === effect.konamiId
    ? { ...card, effects: [...card.effects, responseDefinition] } : card) }));
  const card = state.cards[1], field = monster(card);
  const summoned = apply(state, summon(card, field, 'special'));
  const node = activation(summoned, 'effect', state.cards[0]);
  const choices = [{ kind: 'targets' as const, choiceKey: 'target', cards: [card.instanceId] }];
  const pending = valueOf(applyNode(summoned, { ...node, clauses: [
    { ...clause('select', 'activation'), choices }] }, catalog));
  function resolve(board: GameState) {
    const target = board.cards.find(entry => entry.instanceId === card.instanceId)!;
    const record = step(board, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id },
      { clauses: [clause('destroy', 'resolution', move(target, graveyard, 'destroy', 'effect'))] });
    return applyNode(board, record, catalog);
  }
  const restored = valueOf(decodeGameState(JSON.parse(JSON.stringify(pass(pending)))));
  expect(resolve(restored)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const response = activation(pending, 'response', state.cards[0]);
  const link = { ...response.lifecycle.link, effect: responseRef };
  const responded = valueOf(applyNode(pending, { ...response, lifecycle: { ...response.lifecycle, link },
    versions: { ...response.versions, definitions: [responseRef] } }, catalog));
  const ready = pass(responded);
  const returned = valueOf(applyNode(ready, step(ready, 'node:resolve-response', {
    kind: 'resolve', chainId, linkId: link.id }, { clauses: [
    clause('remove', 'resolution', move({ ...card, location: field }, graveyard, 'destroy', 'effect')),
    clause('return', 'resolution', summon({ ...card, location: graveyard }, monster(card, 0, 1), 'special')),
  ] }), catalog));
  expect(resolve(returned)).toMatchObject({ ok: false, judgment: { status: '条件を満たさない',
    finding: { code: 'target-occurrence-mismatch', clauseKey: 'destroy' } } });
  const legacy = JSON.parse(JSON.stringify(returned));
  legacy.chain.links[0].activationChoices[0].targetLocations[0].location = card.location;
  expect(resolve(valueOf(decodeGameState(legacy)))).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-choice-invalid' } });
  delete legacy.chain.links[0].activationChoices[0].targetLocations;
  expect(resolve(valueOf(decodeGameState(legacy)))).toMatchObject({ ok: true,
    judgment: { status: '情報不足', finding: { code: 'target-occurrence-unknown' } } });
  const changedDuringActivation = valueOf(applyNode(summoned, { ...node, clauses: [
    { ...clause('select', 'activation'), choices },
    clause('leave', 'activation', move({ ...card, location: field }, graveyard, 'destroy', 'effect')),
    clause('return', 'activation', summon({ ...card, location: graveyard }, monster(card, 0, 2), 'special')),
  ] }, catalog));
  expect(resolve(pass(changedDuringActivation))).toMatchObject({ ok: false,
    diagnostic: { code: 'target-occurrence-mismatch' } });
});

it('keeps auxiliary target choices and their prerequisites with the effect that supplied them', () => {
  const selector = { side: 'actor', zones: ['monster'] };
  const select = { ...cost, key: 'select', action: { kind: 'choose' }, choices: [
    { kind: 'targets', key: 'target', selector, minimum: 1, maximum: 1 }] };
  const input = data([select]);
  const ref = { ...effect, effectKey: 'auxiliary' };
  const auxiliary = { ...base, ...ref, timing: { phases: ['main1'], opportunity: 'continuous' },
    clauses: [cost, select, { ...cost, key: 'negate', phase: 'resolution', requiresApplied: cost.key,
      subjectChoice: 'target', action: { kind: 'negateInstance', selector, duration: 'endOfTurn' } }] };
  const catalog = valueOf(decodeCatalog({ ...input, cards: input.cards.map(card => card.konamiId === ref.konamiId
    ? { ...card, effects: [...card.effects, auxiliary] } : card) }));
  const { state } = scene([]);
  const [first, second] = state.cards;
  const field = apply(state, summon(first, monster(first), 'special'), summon(second, monster(second, 1), 'special'));
  const node = activation(field, 'effect', { ...first, location: monster(first) });
  const selectCard = (card: typeof first) => ({ ...clause('select', 'activation'),
    choices: [{ kind: 'targets' as const, choiceKey: 'target', cards: [card.instanceId] }] });
  const waiting = pass(valueOf(applyNode(field, { ...node, clauses: [
    selectCard(first), { ...clause('pay', 'activation', payment), effect: ref }, { ...selectCard(second), effect: ref },
  ] }, catalog)));
  const restored = valueOf(decodeGameState(JSON.parse(JSON.stringify(waiting))));
  const returned = apply(restored, move({ ...second, location: monster(second, 1) }, graveyard, 'destroy', 'effect'),
    summon({ ...second, location: graveyard }, monster(second, 1, 1), 'special'));
  for (const [board, location, allowed] of [[restored, monster(second, 1), true], [returned, monster(second, 1, 1), false]] as const) {
    const occurrence = { instanceId: second.instanceId, occurrenceId: location.occurrenceId };
    const resolve = step(board, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id },
      { clauses: [{ ...clause('negate', 'resolution', { kind: 'negateInstance', occurrence, duration: 'endOfTurn' }), effect: ref }] });
    const result = applyNode(board, resolve, catalog);
    if (allowed) expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    else expect(result).toMatchObject({ ok: false, diagnostic: { code: 'target-occurrence-mismatch' } });
  }
});

it('resolves an older hand target when its selector excludes all field zones', () => {
  const select = { ...cost, key: 'select', action: { kind: 'choose' }, choices: [
    { kind: 'targets', key: 'hand-card', selector, minimum: 1, maximum: 1 }] };
  const send = { ...cost, key: 'send', phase: 'resolution', subjectChoice: 'hand-card',
    action: { kind: 'move', selector, to: 'graveyard', reason: 'send', cause: 'effect' } };
  const { state, node, catalog } = scene([select, send]);
  const card = state.cards[1];
  const choices = [{ kind: 'targets' as const, choiceKey: 'hand-card', cards: [card.instanceId] }];
  const pending = valueOf(applyNode(state, { ...node, clauses: [
    { ...clause('select', 'activation'), choices }] }, catalog));
  const legacy = JSON.parse(JSON.stringify(pass(pending)));
  delete legacy.chain.links[0].activationChoices[0].targetLocations;
  const ready = valueOf(decodeGameState(legacy));
  const record = step(ready, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id },
    { clauses: [clause('send', 'resolution', move(card, graveyard, 'send', 'effect'))] });
  expect(applyNode(ready, record, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
});

it.each(['activation', 'resolution'] as const)('checks the phase of an auxiliary payment at %s', stage => {
  const { state, node } = scene([]);
  const ref = { ...effect, effectKey: 'continuous' };
  for (const phase of ['main1', 'end']) {
    const input = data([]);
    const auxiliary = { ...base, ...ref, clauses: [{ ...cost, phase: stage }],
      timing: { opportunity: 'continuous', phases: [phase] } };
    const catalog = valueOf(decodeCatalog({ ...input, cards: input.cards.map(card =>
      card.konamiId === ref.konamiId ? { ...card, effects: [...card.effects, auxiliary] } : card) }));
    const board = stage === 'activation' ? state : pass(valueOf(applyNode(state, node, catalog)));
    const record = stage === 'activation' ? node : step(board, 'node:resolve', {
      kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
    const result = applyNode(board, { ...record, clauses: [{ ...clause('pay', stage, payment), effect: ref }] }, catalog);
    if (phase === 'main1') expect(result).toMatchObject({ ok: true, value: { players: { self: { lifePoints: 7900 } } } });
    else expect(result).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid', clauseKey: 'pay' } });
    expect(state.players.self.lifePoints).toBe(8000);
  }
});

it('rejects invalid option references at the precise catalog field', () => {
  const select = { ...cost, key: 'select', action: { kind: 'choose' }, choices: [
    { key: 'route', kind: 'option', optionKeys: ['pay', 'pass'] },
    { key: 'card', kind: 'cards', selector, minimum: 1, maximum: 1 }] };
  const guarded = { ...cost, whenOption: { choiceKey: 'route', optionKey: 'pay' } };
  expect(decodeCatalog(data([select, guarded])).ok).toBe(true);
  for (const [choiceKey, optionKey, field] of [['route', 'typo', 'optionKey'],
    ['missing', 'pay', 'choiceKey'], ['card', 'pay', 'choiceKey']]) {
    const result = decodeCatalog(data([select, { ...guarded, whenOption: { choiceKey, optionKey } }]));
    expect(result).toMatchObject({ ok: false, diagnostic: {
      path: ['cards', 2, 'effects', 0, 'clauses', 1, 'whenOption', field] } });
  }
  expect(decodeCatalog(data([guarded, select])).ok).toBe(false);
  const { state, node, catalog } = scene([select, guarded]);
  const skipped: ClauseOutcome = { ...clause('pay', 'activation'), status: 'skipped',
    code: 'other-option', reason: '支払わない選択肢を選びました。' };
  for (const optionKey of ['pay', 'pass']) {
    const chosen = { ...clause('select', 'activation'), choices: [
      { kind: 'option' as const, choiceKey: 'route', optionKey },
      { kind: 'cards' as const, choiceKey: 'card', cards: [state.cards[0].instanceId] }] };
    const result = applyNode(state, { ...node, clauses: [chosen, skipped] }, catalog);
    expect(result.ok).toBe(optionKey === 'pass');
  }
});

it('refuses a reserved hand cost in either order with an unsupported declaration', () => {
  const declaration = { ...cost, key: 'name', action: { kind: 'declareName' } };
  const discard = { ...cost, key: 'discard', action: { kind: 'move', selector,
    to: 'graveyard', reason: 'discard', cause: 'cost' } };
  for (const isFirst of [true, false]) {
    const { state, catalog, node } = scene(isFirst ? [declaration, discard] : [discard, declaration]);
    const card = state.cards[1], reserved = { ...state, reserved: [card.instanceId] };
    const name = clause('name', 'activation', { kind: 'declareName', player: 'self', historyKey: 'names', konamiId: 90001 });
    const paid = clause('discard', 'activation', move(card, graveyard, 'discard', 'cost'));
    const snapshot = structuredClone(reserved);
    expect(applyNode(reserved, { ...node, clauses: isFirst ? [name, paid] : [paid, name] }, catalog))
      .toMatchObject({ ok: false, judgment: { status: '条件を満たさない', finding: {
        code: 'reserved-hand-cost', clauseKey: 'discard', path: ['clauses', isFirst ? 1 : 0, 'operations', 0, 'card'] } } });
    expect(reserved).toEqual(snapshot);
    const operations = isFirst ? [...name.operations, ...paid.operations] : [...paid.operations, ...name.operations];
    expect(applyOperations(reserved, operations, { ...context, catalog })).toMatchObject({ ok: false,
      status: '条件を満たさない', diagnostic: { code: 'reserved-hand-cost', path: ['operations', isFirst ? 1 : 0, 'card'] } });
  }
});
