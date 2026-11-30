import { expect, it } from 'vitest';
import {
  applyNode, decodeCatalog, decodeClauseAction, decodeGameState, decodeRecordedOperation, type EffectDefinition,
} from '../../src/core';
import { apply, context, graveyard, move } from './helpers/reducerBoards';
import { activation, chainId, clause, close, commit, effect, pass, resolve, response, skipped, step, summonStarter }
  from './helpers/historyNodes';

it('keeps a self-tributed field activation negated and permits a fresh graveyard activation', () => {
  const { source, state } = summonStarter();
  const occurrence = { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId };
  const negated = apply(state, { kind: 'negateInstance', occurrence, duration: 'endOfTurn', resetsWhenFaceDown: true });
  const node = activation(negated, 'tribute', source);
  const paid = commit(negated, { ...node, clauses: [clause('release', 'activation',
    move(source, graveyard, 'release', 'cost'))] }).value;
  const saved = decodeGameState(JSON.parse(JSON.stringify(paid)));
  if (!saved.ok) throw new Error(JSON.stringify(saved.diagnostic));
  const result = resolve(pass(saved.value), [skipped('instance-effects-negated')]);
  expect(result.resolution).toBe('instanceNegated');
  const next = close(result.value);
  const fresh = activation(next, 'grave', { ...source, location: graveyard }, 'self', 'chain:grave');
  expect(resolve(pass(commit(next, fresh).value)).resolution).toBe('normal');
});

it('resets turn-limited negation when set and flipped according to the recorded definition', () => {
  const { source, state } = summonStarter();
  const occurrence = { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId };
  const down = { ...source.location, face: 'down', position: 'defense' } as const;
  for (const resetsWhenFaceDown of [true, false]) {
    const negated = apply(state, { kind: 'negateInstance', occurrence, duration: 'endOfTurn', resetsWhenFaceDown });
    const flipped = apply(negated, move(source, down, 'place', 'effect'),
      move({ ...source, location: down }, source.location, 'place', 'effect'));
    const fresh = commit(flipped, activation(flipped, 'fresh', source)).value;
    expect(resolve(pass(fresh)).resolution).toBe(resetsWhenFaceDown ? 'normal' : 'instanceNegated');
  }
});

it.each([true, false])('replays the same self-tribute with negatesPendingAfterDeparture=%s', policy => {
  const { source, state } = summonStarter();
  const occurrence = { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId };
  const definition = decodeClauseAction({ kind: 'negateInstance', selector: { side: 'other', zones: ['monster'] },
    duration: 'whileFaceUp', negatesPendingAfterDeparture: policy });
  if (!definition.ok || definition.value.kind !== 'negateInstance') throw new Error('expected definition');
  const { kind, duration, negatesPendingAfterDeparture } = definition.value;
  const operation = decodeRecordedOperation({ kind, duration, negatesPendingAfterDeparture, occurrence });
  if (!operation.ok) throw new Error(operation.diagnostic.reason);
  const saved = decodeGameState(JSON.parse(JSON.stringify(apply(state, operation.value))));
  if (!saved.ok) throw new Error(saved.diagnostic.reason);
  // 場に残れば、どちらの方針でも同じ効果が無効になる。
  const stays = activation(saved.value, 'stay', source);
  expect(resolve(pass(commit(saved.value, stays).value)).resolution).toBe('instanceNegated');
  const node = activation(saved.value, 'tribute', source);
  const paid = commit(saved.value, { ...node, clauses: [clause('release', 'activation',
    move(source, graveyard, 'release', 'cost'))] }).value;
  const result = resolve(pass(paid), policy ? [skipped('instance-effects-negated')] : [
    clause('pay', 'resolution', { kind: 'payLifePoints', player: 'opponent', amount: 100 }),
  ]);
  expect(result.resolution).toBe(policy ? 'instanceNegated' : 'normal');
  expect(result.value.players.opponent.lifePoints).toBe(policy ? 8000 : 7900);
  expect(result.value.cards.find(card => card.instanceId === source.instanceId)?.location).toEqual(graveyard);
});

it('rejects a rule move from hand when the chain has no cleanup obligations', () => {
  const { source, state } = summonStarter();
  const last = resolve(pass(commit(state, activation(state, 'first', source)).value)).value;
  const handCard = last.cards.find(card => card.location.zone === 'hand')!;
  const unrelated = move(handCard, graveyard, 'send', 'rule');
  const before = structuredClone(last);
  const end = step(last, 'node:end', { kind: 'closeChain', chainId,
    opens: { kind: 'afterChain', chainId, id: 'window:next' } }, { clauses: [clause('cleanup', 'chainClose', unrelated)] });
  expect(applyNode(last, end, context.catalog)).toMatchObject({ ok: false, diagnostic: {
    code: 'chain-cleanup-unbound', path: ['clauses', 0, 'operations', 0], detail: handCard.instanceId } });
  expect(last).toStrictEqual(before);
});

function resolveTrapChain() {
  const { source, state } = summonStarter();
  const first = commit(state, activation(state, 'first', source)).value;
  const node = response(first, 'trap');
  const definition: EffectDefinition = { ...effect, konamiId: 90004, domain: 'spellTrap', requiresSourceCleanup: true,
    timing: { phases: ['main1'], opportunity: 'response' }, conditions: [], usage: [], evidenceIds: [], clauses: [{
      key: 'negate', phase: 'resolution', isMandatory: false, capability: 'supported', choices: [], evidenceId: 'rule',
      action: { kind: 'negateInstance', selector: { side: 'other', zones: ['monster'] },
        duration: 'endOfTurn', resetsWhenFaceDown: true } },
      { key: 'activate', phase: 'activation', isMandatory: true, capability: 'supported', choices: [], evidenceId: 'rule',
        action: { kind: 'move', selector: { side: 'actor', zones: ['hand'] }, reason: 'place', cause: 'rule', to: 'spellTrap' } },
      { key: 'leave', phase: 'resolution', isMandatory: false, capability: 'supported', choices: [], evidenceId: 'rule',
        action: { kind: 'move', selector: { side: 'actor', zones: ['spellTrap'] }, reason: 'send', cause: 'effect', to: 'graveyard' } },
      { key: 'return', phase: 'resolution', isMandatory: false, capability: 'supported', choices: [], evidenceId: 'rule',
        action: { kind: 'move', selector: { side: 'actor', zones: ['graveyard'] }, reason: 'place', cause: 'effect', to: 'spellTrap' } }] };
  const decoded = decodeCatalog({ evidence: [], cards: [...context.catalog.cards, { konamiId: 90004, name: 'Trap',
    revision: '1', attributes: { kinds: ['trap'] }, effects: [definition], aliases: [], evidenceIds: [] }] });
  if (!decoded.ok) throw new Error(decoded.diagnostic.reason);
  const catalog = decoded.value;
  const trap = node.lifecycle.link.source;
  const ref = { ...effect, konamiId: 90004, domain: 'spellTrap' } as const;
  const link = { ...node.lifecycle.link, effect: ref };
  const field = { zone: 'spellTrap', position: 'spellTrap', player: 'opponent', slot: 0, controller: 'opponent',
    face: 'up', occurrenceId: 'occurrence:trap' } as const;
  const activationResult = commit(first, { ...node, lifecycle: { ...node.lifecycle, link }, versions: { ...node.versions, definitions: [ref] },
    premises: [{ ...node.premises[0], kind: 'introduce', cards: [{ ...trap, owner: 'opponent',
      identity: { kind: 'known', konamiId: 90004 } }] }],
    clauses: [clause('activate', 'activation', move(trap, field, 'place', 'rule'))] }, catalog);
  expect(activationResult.judgment).toMatchObject({ status: '情報不足', finding: { code: 'trap-hand-method-unknown' } });
  const two = activationResult.value;
  const action = definition.clauses[0];
  if (action.capability !== 'supported' || action.action.kind !== 'negateInstance') throw new Error('expected negation');
  const { duration, resetsWhenFaceDown } = action.action;
  const second = resolve(pass(two), [clause('negate', 'resolution', { kind: 'negateInstance', duration, resetsWhenFaceDown,
    occurrence: { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId } })], catalog).value;
  const last = resolve(second, [skipped('instance-effects-negated')], catalog).value;
  const end = step(last, 'node:end', { kind: 'closeChain', chainId, opens: { kind: 'afterChain', chainId, id: 'window:next' } });
  const to = { zone: 'graveyard', player: 'opponent' } as const;
  const send = move({ ...trap, location: field }, to, 'send', 'rule');
  return { two, second, last, trap, field, end, to, send, catalog };
}

it('rejects unrelated moves alone or appended to a valid Trap cleanup', () => {
  const { last, end, send, catalog } = resolveTrapChain();
  const before = structuredClone(last);
  const handCard = last.cards.find(card => card.location.zone === 'hand' && card.owner === 'self')!;
  const unrelated = move(handCard, graveyard, 'send', 'rule');
  for (const [clauses, index, offset] of [
    [[clause('cleanup', 'chainClose', unrelated)], 0, 0],
    [[clause('cleanup', 'chainClose', send, unrelated)], 0, 1],
    [[clause('cleanup', 'chainClose', send), clause('extra', 'chainClose', unrelated)], 1, 0],
  ] as const) {
    expect(applyNode(last, { ...end, clauses }, catalog)).toMatchObject({ ok: false, diagnostic: {
      code: 'chain-cleanup-unbound', path: ['clauses', index, 'operations', offset], detail: handCard.instanceId } });
    expect(last).toStrictEqual(before);
  }
});

it('binds cleanup to both the instance and its still-outstanding field occurrence', () => {
  const { two, last, end, send, catalog, trap, field, to } = resolveTrapChain();
  const other = last.cards.find(card => card.instanceId !== trap.instanceId)!;
  const later = { ...field, occurrenceId: 'occurrence:later' } as const;
  for (const invalid of [
    { ...send, card: { instanceId: other.instanceId, location: field } },
    { ...send, card: { instanceId: trap.instanceId, location: later } },
    move(send.card, { ...field, slot: 1 }, 'place', 'rule'),
  ]) {
    expect(applyNode(last, { ...end, clauses: [clause('cleanup', 'chainClose', invalid)] }, catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'chain-cleanup-unbound' } });
  }
  const moved = resolve(pass(two), [clause('leave', 'resolution', { ...send, cause: 'effect' }), clause('return', 'resolution',
    move({ ...trap, location: to }, later, 'place', 'effect'))], catalog).value;
  const returned = resolve(moved, [], catalog).value;
  expect(commit(returned, end, catalog).value.cards.find(card => card.instanceId === trap.instanceId)?.location).toEqual(later);
  const freshCard = move({ ...trap, location: later }, to, 'send', 'rule');
  expect(applyNode(returned, { ...end, clauses: [clause('cleanup', 'chainClose', freshCard)] }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'chain-cleanup-unbound' } });
});

it('moves a Normal Trap only at chain close and rolls back missing or failed cleanup', () => {
  const { two, second, last, trap, field, end, to, send, catalog } = resolveTrapChain();
  for (const board of [two, second, last]) expect(board.cards.find(card => card.instanceId === trap.instanceId)?.location).toEqual(field);
  expect(applyNode(last, end, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'chain-cleanup-missing' } });
  const before = structuredClone(last);
  expect(applyNode(last, { ...end, clauses: [clause('cleanup', 'chainClose', send, send)] }, catalog)).toMatchObject({ ok: false });
  expect(applyNode(last, { ...end, clauses: [clause('cleanup', 'chainClose', { ...send, cause: 'effect' })] }, catalog)).toMatchObject({ ok: false });
  expect(last).toStrictEqual(before);
  const after = commit(last, { ...end, clauses: [clause('cleanup', 'chainClose', send)] }, catalog).value;
  expect(after.cards.find(card => card.instanceId === trap.instanceId)?.location).toEqual(to);
  expect(after).toMatchObject({ chain: null, window: { kind: 'afterChain', chainId, id: 'window:next' } });
  const banished = { zone: 'banished', face: 'up', player: 'opponent' } as const;
  const alternative = move({ ...trap, location: field }, banished, 'banish', 'rule');
  const replaced = commit(last, { ...end, clauses: [clause('cleanup', 'chainClose', alternative)] }, catalog).value;
  expect(replaced.cards.find(card => card.instanceId === trap.instanceId)?.location).toEqual(banished);
});
