import { expect, it } from 'vitest';
import { applyNode, applyOperations, decodeGameState, type Duration } from '../../src/core';
import { context, graveyard, hand, monster, move, summon } from './helpers/reducerBoards';
import { activation, chainId, clause, close, commit, effect, openHistory, pass, resolve, response,
  skipped, step, summonStarter, createTriggerCatalog } from './helpers/historyNodes';

it('opens separate summon and post-search windows and starts a fresh chain at the latter', () => {
  const { source, state } = summonStarter();
  expect(state).toMatchObject({ chain: null, window: { kind: 'afterProcedure' } });
  const search = activation(state, 'search', source);
  expect(search.lifecycle.respondsTo).toEqual(state.window);
  const pending = commit(state, search).value;
  const passed = pass(pending);
  const card = passed.cards.find(card => card.location.zone === 'deck')!;
  const clauseResult = { ...clause('search', 'resolution', move(card, hand, 'addToHand', 'effect')),
    choices: [{ kind: 'cards' as const, choiceKey: 'to-hand', cards: [card.instanceId] }] };
  const resolved = resolve(passed, [clauseResult]);
  expect(resolved.clauses[0].choices).toEqual(clauseResult.choices);
  expect(resolved.value.cards.find(entry => entry.instanceId === card.instanceId)?.location).toEqual(hand);
  expect(resolved.value.window).toBeNull();
  const closed = close(resolved.value);
  expect(closed.window).toEqual({ kind: 'afterChain', chainId, id: 'window:after-chain:first' });
  const responseNode = response(closed, 'after-search');
  const next = activation(closed, 'after-search', responseNode.lifecycle.link.source, 'opponent', 'chain:next');
  const node = { ...responseNode, lifecycle: next.lifecycle };
  expect(applyNode(closed, responseNode, context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'link-mismatch' } });
  expect(applyNode(closed, { ...node, lifecycle: { ...node.lifecycle, respondsTo: pending.window! } },
    context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
  expect(commit(closed, node).value.chain).toMatchObject({ id: 'chain:next', links: [{ link: { number: 1 } }] });
});

it('replays either chosen order of simultaneous triggers through JSON', () => {
  const { opening, procedure, source } = summonStarter();
  const first = { effect, source };
  const second = { effect: { ...effect, effectKey: 'second-trigger' }, source: {
    instanceId: opening.cards[1].instanceId, location: hand } };
  if (procedure.lifecycle.kind !== 'procedure') throw new Error('expected procedure');
  const catalog = createTriggerCatalog(first.effect, second.effect);
  for (const order of [[first, second], [second, first]]) {
    const node = { ...procedure, lifecycle: { ...procedure.lifecycle, triggerOrder: order } };
    const state = commit(opening, node, catalog).value;
    expect(state.pendingTriggers).toEqual(order);
    expect(applyNode(state, step(state, 'node:early-pass', { kind: 'pass', window: state.window! }),
      context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'trigger-order-invalid' } });
    let current = state;
    for (const trigger of order) {
      const node = activation(current, trigger.effect.effectKey, trigger.source);
      const lifecycle = { ...node.lifecycle, link: { ...node.lifecycle.link, effect: trigger.effect } };
      expect(applyNode(current, response(current, 'interrupt'), context.catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'trigger-order-invalid' } });
      current = commit(current, { ...node, lifecycle }, catalog).value;
    }
    expect(current.pendingTriggers).toEqual([]);
    expect(current.chain!.links.map(entry => entry.link.effect.effectKey)).toEqual(order.map(entry => entry.effect.effectKey));
    expect(decodeGameState(JSON.parse(JSON.stringify(current)))).toEqual({ ok: true, value: current });
    expect(close(resolve(resolve(pass(current)).value).value).chain).toBeNull();
  }
});

it('rejects duplicate identifiers, stale parents, wrong phases and inconsistent chain references', () => {
  const state = openHistory();
  const node = activation(state, 'first', state.cards[0]);
  const first = commit(state, node).value;
  const second = response(first, 'second');
  const stalePass = step(first, 'node:stale', { kind: 'pass', window: { ...node.lifecycle.opens, linkId: 'link:other' } });
  const prematureClose = step(first, 'node:stale', { kind: 'closeChain', chainId,
    opens: { kind: 'afterChain', id: 'window:closed', chainId } });
  const point = second.lifecycle;
  for (const [candidate, code] of [
    [stalePass, 'window-mismatch'], [prematureClose, 'chain-close-invalid'],
    [{ ...second, phase: 'main2' }, 'history-phase-invalid'],
    [{ ...second, parentId: null }, 'history-prefix-invalid'],
    [{ ...second, id: node.id }, 'history-prefix-invalid'],
    [{ ...second, lifecycle: { ...point, opens: { ...point.opens, id: node.lifecycle.opens.id } } }, 'window-mismatch'],
    [{ ...second, lifecycle: { ...point, link: { ...point.link, number: 3 } } }, 'link-mismatch'],
    [{ ...second, lifecycle: { ...point, link: { ...point.link, committedAt: node.id } } }, 'link-mismatch'],
    [{ ...second, lifecycle: { ...point, opens: { ...point.opens, linkId: 'link:first' } } }, 'link-mismatch'],
    [{ ...second, lifecycle: { ...point, link: { ...point.link, chainId: 'chain:other' } } }, 'link-mismatch'],
    [{ ...second, clauses: [{ ...clause('target', 'activation'),
      choices: [{ kind: 'targets', choiceKey: 'target', cards: ['instance:sibling'] }] }] }, 'history-card-missing'],
  ] as const) {
    expect(applyNode(first, candidate, context.catalog)).toMatchObject({ ok: false, diagnostic: { code } });
  }
});

it.each(['endOfChain', 'endOfTurn', 'whileFaceUp', 'whileOnField', 'permanent'] as const)(
  'honors the recorded %s duration and never negates a new occurrence', (duration: Duration) => {
    const { source, state } = summonStarter();
    const occurrence = { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId };
    const pending = commit(state, activation(state, 'first', source)).value;
    const two = commit(pending, response(pending, 'second')).value;
    const waiting = resolve(pass(two), [clause('negate', 'resolution',
      { kind: 'negateInstance', occurrence, duration })]).value;
    const result = resolve(waiting, [skipped('instance-effects-negated')]);
    expect(result.resolution).toBe('instanceNegated');
    const closed = close(result.value);
    expect(closed.negatedEffects).toHaveLength(duration === 'endOfChain' ? 0 : 1);
    const nextTurn = pass({ ...closed, turn: closed.turn + 1 });
    expect(nextTurn.negatedEffects).toHaveLength(['endOfTurn', 'endOfChain'].includes(duration) ? 0 : 1);
    const changed = applyOperations(waiting, [move(source, graveyard, 'destroy', 'effect'),
      summon({ ...source, location: graveyard }, monster(source, 0, 1), 'special')], context);
    if (!changed.ok) throw new Error(changed.diagnostic.reason);
    const oldLink = resolve(changed.value);
    expect(oldLink.resolution).toBe('instanceNegated');
    const freshWindow = close(oldLink.value);
    const returned = freshWindow.cards.find(card => card.instanceId === source.instanceId)!;
    const again = commit(freshWindow, activation(freshWindow, 'again', returned, 'self', 'chain:again')).value;
    expect(resolve(pass(again)).resolution).toBe('normal');
    expect(applyOperations(changed.value, [{ kind: 'negateInstance', occurrence, duration }], context))
      .toMatchObject({ ok: false, diagnostic: { code: 'negation-source-missing' } });
    const down = applyOperations(waiting, [move(source, { ...source.location, face: 'down' }, 'place', 'effect')], context);
    if (!down.ok) throw new Error(down.diagnostic.reason);
    if (duration === 'whileFaceUp') expect(down.value.negatedEffects).toHaveLength(0);
  });
