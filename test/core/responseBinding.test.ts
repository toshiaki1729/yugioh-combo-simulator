import { expect, it } from 'vitest';
import {
  applyNode, decodeCardDefinition, decodeCatalog, decodeEffectDefinition, type ClauseOutcome,
  type GameState, type LinkId,
} from '../../src/core';
import { base, cost, data } from './helpers/bindingScene';
import { valueOf } from './helpers/branchRoute';
import { activation, chainId, clause, close, commit, openHistory, pass, resolve, step, summonStarter } from './helpers/historyNodes';
import { apply, graveyard, monster, move, summon } from './helpers/reducerBoards';

const timing = { phases: ['main1'], opportunity: ['open', 'response'] };
const resolution = { ...cost, phase: 'resolution' };
const triggerSource = { side: 'either', zones: ['monster'], relation: 'triggerSource' };

function buildChain(clauses: unknown[]) {
  const catalog = valueOf(decodeCatalog(data(clauses, { timing })));
  const opening = openHistory();
  const board = apply(opening, ...opening.cards.slice(0, 2).map((card, index) =>
    summon(card, monster(card, index), 'special')));
  const first = commit(board, activation(board, 'first', board.cards[0]), catalog).value;
  const second = commit(first, activation(first, 'second', first.cards[1]), catalog).value;
  const third = commit(second, activation(second, 'third', second.cards[2]), catalog).value;
  const ready = commit(third, step(third, 'node:pass', { kind: 'pass', window: third.window! }), catalog).value;
  return { first, second, ready, catalog };
}

function settle(state: GameState, linkId: LinkId, clauses: ClauseOutcome[]) {
  return step(state, 'node:resolve', { kind: 'resolve', chainId, linkId }, { clauses });
}

it.each(['negateEffect', 'negateActivation'] as const)(
  'binds %s at link three to link two through the saved response window', kind => {
    const { ready, catalog } = buildChain([{ ...resolution, key: 'counter',
      action: { kind, link: 'respondedLink' } }]);
    const record = (linkId: LinkId) => settle(ready, 'link:third', [clause('counter', 'resolution', { kind, linkId })]);
    expect(applyNode(ready, record('link:first'), catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'clause-operation-invalid', clauseKey: 'counter' } });
    const accepted = commit(ready, record('link:second'), catalog);
    expect(accepted.value.chain?.links.map(entry => entry.status)).toEqual([
      'pending', kind === 'negateEffect' ? 'effectNegated' : 'activationNegated', 'resolved',
    ]);
    expect(accepted.value.manualNodeIds).toEqual([]);
  });

it('checks a triggerSource choice at activation against the open link window', () => {
  const { second, catalog } = buildChain([{ ...cost, key: 'witness', isMandatory: false,
    choices: [{ kind: 'cards', key: 'source', selector: triggerSource, minimum: 1, maximum: 1 }],
    action: { kind: 'choose' } }]);
  const third = activation(second, 'response', second.cards[2]);
  for (const [index, card] of second.cards.slice(0, 2).entries()) {
    const outcome: ClauseOutcome = { ...clause('witness', 'activation'),
      choices: [{ kind: 'cards', choiceKey: 'source', cards: [card.instanceId] }] };
    const result = applyNode(second, { ...third, clauses: [outcome] }, catalog);
    if (index === 0) expect(result).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
    else expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
});

it('destroys only the triggering occurrence and resolves without destruction after it leaves', () => {
  const { ready, catalog } = buildChain([
    { ...resolution, key: 'present', action: { kind: 'checkPresence', subject: 'triggerSource' } },
    { ...resolution, key: 'remove', requiresApplied: 'present',
      action: { kind: 'move', selector: triggerSource, to: 'graveyard', reason: 'destroy', cause: 'effect' } },
  ]);
  const [other, source] = ready.cards;
  const present = clause('present', 'resolution');
  const destroy = (card: typeof source) => clause('remove', 'resolution', move(card, graveyard, 'destroy', 'effect'));
  const absent: ClauseOutcome[] = [
    { ...present, status: 'failed', code: 'source-left', reason: '場を離れました。' },
    { ...clause('remove', 'resolution'), status: 'skipped', code: 'source-left', reason: '場を離れました。' },
  ];
  expect(applyNode(ready, settle(ready, 'link:third', [present, destroy(other)]), catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch', clauseKey: 'remove' } });
  expect(applyNode(ready, settle(ready, 'link:third', absent), catalog)).toMatchObject({ ok: false });
  const removed = commit(ready, settle(ready, 'link:third', [present, destroy(source)]), catalog);
  expect(removed.value.cards[1].location).toEqual(graveyard);
  expect(removed.value.chain?.links[1].status).toBe('pending');

  const left = apply(ready, move(source, graveyard, 'destroy', 'effect'));
  const returned = apply(left, summon(left.cards[1], monster(source, 1, 1), 'special'));
  for (const board of [left, returned]) {
    expect(applyNode(board, settle(board, 'link:third', [present, destroy(board.cards[1])]), catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'present' } });
    const result = commit(board, settle(board, 'link:third', absent), catalog);
    expect(result).toMatchObject({ resolution: 'normal', judgment: { status: '合法' } });
    expect(result.value.cards).toEqual(board.cards);
    expect(result.value.manualNodeIds).toEqual([]);
  }
});

it('checks the resolving source against its original occurrence, zone, face and negation', () => {
  const { first, catalog } = buildChain([{ ...resolution, key: 'present',
    action: { kind: 'checkPresence', subject: 'faceUpSourceInZone' } }]);
  const ready = commit(first, step(first, 'node:pass', { kind: 'pass', window: first.window! }), catalog).value;
  const source = ready.cards[0], field = source.location;
  if (field.zone !== 'monster') throw new Error('Expected field source');
  const present = clause('present', 'resolution');
  const failed: ClauseOutcome = { ...present, status: 'failed', code: 'unavailable', reason: '適用できません。' };
  const check = (state: GameState, outcome: ClauseOutcome) =>
    applyNode(state, settle(state, 'link:first', [outcome]), catalog);
  const left = apply(ready, move(source, graveyard, 'destroy', 'effect'));
  const returned = apply(left, summon(left.cards[0], monster(source, 0, 1), 'special'));
  const down = apply(ready, move(source, { ...field, face: 'down', position: 'defense' }, 'place', 'effect'));
  const moved = apply(ready, move(source, { ...field, slot: 2 }, 'place', 'effect'));
  expect(check(ready, present)).toMatchObject({ ok: true });
  expect(check(ready, failed)).toMatchObject({ ok: false });
  const transferred = apply(ready, move(source, { ...field, player: 'opponent', controller: 'opponent' }, 'place', 'effect'));
  for (const state of [moved, transferred]) {
    expect(check(state, present)).toMatchObject({ ok: true });
    expect(check(state, failed)).toMatchObject({ ok: false });
  }
  for (const state of [left, returned, down]) {
    expect(check(state, present)).toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
    expect(check(state, failed)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
  const negated = apply(ready, { kind: 'negateInstance', duration: 'endOfTurn',
    occurrence: { instanceId: source.instanceId, occurrenceId: field.occurrenceId } });
  expect(check(negated, present)).toMatchObject({ ok: false });
  expect(check(negated, failed)).toMatchObject({ ok: false });
  expect(check(negated, { ...present, status: 'skipped', code: 'instance-effects-negated', reason: '無効になりました。' }))
    .toMatchObject({ ok: true, resolution: 'instanceNegated', judgment: { status: '合法' } });
});

it.each(['afterProcedure', 'afterChain'] as const)('keeps %s separate from open play until passed', kind => {
  let { state } = summonStarter();
  if (kind === 'afterChain') {
    const pending = commit(state, activation(state, 'one', state.cards[0])).value;
    state = close(resolve(pass(pending)).value);
  }
  const attempt = (board: GameState, opportunity: string | string[]) => {
    const catalog = valueOf(decodeCatalog(data([], { timing: { phases: ['main1'], opportunity } })));
    return applyNode(board, activation(board, 'next', board.cards[0], 'self', 'chain:next'), catalog);
  };
  expect(state.window?.kind).toBe(kind);
  const opened = pass(state);
  for (const opportunity of ['open', ['open', 'linkResponse']]) {
    expect(attempt(state, opportunity)).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
    expect(attempt(opened, opportunity)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
  expect(attempt(state, 'response')).toMatchObject({ ok: true });
  expect(attempt(opened, 'response')).toMatchObject({ ok: false });
});

it.each([
  { zones: ['monster'], requiresSameController: true },
  { zones: ['monster'], requiresSameSlot: true },
  { zones: ['monster', 'spellTrap'] },
])('uses only the field constraints recorded in %j', requiredField => {
  const { first, catalog } = buildChain([{ ...resolution, key: 'present',
    action: { kind: 'checkPresence', subject: 'faceUpSourceInZone', requiredField } }]);
  const ready = pass(first), source = ready.cards[0], field = source.location;
  if (field.zone !== 'monster') throw new Error('Expected field source');
  const slot = apply(ready, move(source, { ...field, slot: 2 }, 'place', 'effect'));
  const controller = apply(ready, move(source, { ...field, controller: 'opponent', player: 'opponent' }, 'place', 'effect'));
  const spell = apply(ready, move(source, { ...field, zone: 'spellTrap', position: 'spellTrap' }, 'place', 'effect'));
  const present = clause('present', 'resolution');
  const failed: ClauseOutcome = { ...present, status: 'failed', code: 'unavailable', reason: '適用できません。' };
  for (const [board, available] of [
    [ready, true], [slot, !requiredField.requiresSameSlot],
    [controller, !requiredField.requiresSameSlot && !requiredField.requiresSameController],
    [spell, requiredField.zones.includes('spellTrap')],
  ] as const) {
    expect(applyNode(board, settle(board, 'link:first', [present]), catalog).ok).toBe(available);
    expect(applyNode(board, settle(board, 'link:first', [failed]), catalog).ok).toBe(!available);
  }
});

it('decodes only nonempty, distinct activation opportunities and unambiguous revision pins', () => {
  for (const opportunity of [[], ['open', 'open'], ['response', 'procedure'], ['continuous'], ['invalid']]) {
    expect(decodeEffectDefinition({ ...base, timing: { ...timing, opportunity } })).toMatchObject({ ok: false });
  }
  const card = data([]).cards.find(card => card.konamiId === base.konamiId)!;
  expect(decodeCardDefinition({ ...card, previousEffects: card.effects })).toMatchObject({
    ok: false, diagnostic: { code: 'duplicate-id', path: ['previousEffects', 0, 'effectKey'] },
  });
  expect(decodeCardDefinition({ ...card, previousEffects: [{ ...base, konamiId: 123 }] })).toMatchObject({
    ok: false, diagnostic: { code: 'effect-owner-mismatch', path: ['previousEffects', 0, 'konamiId'] },
  });
});
