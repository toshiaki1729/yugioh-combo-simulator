import { expect, it } from 'vitest';
import {
  applyNode, applyOperations, decodeCatalog, decodeExecutableNode, decodeGameState, type CardOutcome, type ClauseOutcome,
  type EffectDefinition, type GameState, type InstanceId,
} from '../../src/core';
import { context, graveyard, hand, monster, move, summon } from './helpers/reducerBoards';
import { valueOf } from './helpers/branchRoute';
import { activation, chainId, clause, close, commit, effect, openHistory, pass, resolve, response,
  skipped, step, summonStarter } from './helpers/historyNodes';

function expectBoardDecodes(state: GameState) {
  const decoded = decodeGameState(JSON.parse(JSON.stringify(state)));
  expect(decoded).toEqual({ ok: true, value: state });
}

it('commits activation costs, choices and usage transitions atomically', () => {
  const parent = openHistory();
  const activationNode = activation(parent, 'starter', parent.cards[0]);
  const transitions = ['reserve', 'consume'] as const;
  const usageTransitions = transitions.map(transition => ({ kind: 'usage' as const,
    subject: { player: 'self' as const, scope: 'player' as const, policyKey: 'limit' },
    effect, commitment: { linkId: activationNode.lifecycle.link.id }, transition }));
  const cost = clause('cost', 'activation', { kind: 'payLifePoints', player: 'self', amount: 1000 });
  const target = { ...clause('target', 'activation'), choices: [
    { kind: 'targets' as const, choiceKey: 'target', cards: [parent.cards[1].instanceId] }] };
  const node = { ...activationNode, usageTransitions, clauses: [cost, target] };
  const snapshot = structuredClone(parent);
  const failure = applyNode(parent, { ...node, clauses: [cost, target, clause('overdraw', 'activation',
    { kind: 'payLifePoints', player: 'self', amount: 8000 })] }, context.catalog);
  expect(failure).toMatchObject({ ok: false, diagnostic: { nodeId: node.id, clauseKey: 'overdraw',
    code: 'life-point-payment-invalid', path: ['clauses', 2, 'operations', 0, 'amount'] } });
  const contradictory = ['reserve', 'confirm', 'consume', 'release'] as const;
  expect(applyNode(parent, { ...node, usageTransitions: contradictory.map(transition =>
    ({ ...usageTransitions[0], transition })) }, context.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'usage-transition-invalid' } });
  const result = commit(parent, node);
  expect(result.value.players.self.lifePoints).toBe(7000);
  expect(result.value.history?.at(-1)?.usageTransitions).toEqual(usageTransitions);
  expect(result.value.chain?.links).toEqual([{ link: node.lifecycle.link, status: 'pending',
    activationChoices: [{ clauseKey: 'target', choices: target.choices, targetLocations: [
      { instanceId: parent.cards[1].instanceId, location: parent.cards[1].location }] }] }]);
  expect(result.clauses[1]).toMatchObject({ choices: target.choices, reason: expect.any(String) });
  expect(result.judgment).toMatchObject({ status: '情報不足', scope: 'clause', origin: 'recomputed',
    finding: { code: 'definition-missing' } });
  expect(applyNode(parent, { ...node, clauses: [{ ...target, phase: 'resolution' }] }, context.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-phase-invalid' } });
  const early = clause('before-commit', 'activation', { kind: 'negateActivation', linkId: node.lifecycle.link.id });
  expect(applyNode(parent, { ...node, clauses: [cost, early] }, context.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'pending-link-missing', clauseKey: 'before-commit' } });
  expect(parent).toStrictEqual(snapshot);
  expectBoardDecodes(result.value);
});

it('binds two opponent responses to successive windows and resolves links 3, 2, 1 after passing', () => {
  const { state, source } = summonStarter();
  const first = commit(state, activation(state, 'first', source)).value;
  const second = response(first, 'second');
  const stacked = commit(first, second).value;
  expect(second.lifecycle.respondsTo).toEqual(first.window);
  expect(stacked.chain?.links[1].respondsTo).toEqual(first.window);
  expect(decodeExecutableNode(JSON.parse(JSON.stringify(second)))).toEqual({ ok: true, value: second });
  expect(stacked.chain?.links[1].link).toMatchObject({ number: 2, source: { location: { zone: 'hand' } } });
  expect(stacked.cards.at(-1)?.location).toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(stacked.assumptions).toEqual(second.premises[0].assumptions);
  const third = response(stacked, 'third');
  const wrongWindow = { ...third, lifecycle: { ...third.lifecycle, respondsTo: first.window! } };
  expect(applyNode(stacked, wrongWindow, context.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'window-mismatch' } });
  const top = commit(stacked, third).value;
  expect(top.chain?.links.map(entry => [entry.link.actor, entry.link.number])).toEqual([
    ['self', 1], ['opponent', 2], ['opponent', 3]]);
  expect(applyNode(top, step(top, 'node:early', { kind: 'resolve', chainId, linkId: 'link:third' },
    { actor: 'opponent' }), context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'resolution-order-invalid' } });
  const passed = pass(top);
  expect(passed.window).toBeNull();
  expect(applyNode(passed, step(passed, 'node:stale-pass', { kind: 'pass', window: top.window! }), context.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
  expect(applyNode(passed, response(passed, 'late'), context.catalog)).toMatchObject({ ok: false });
  expect(applyNode(passed, step(passed, 'node:early', { kind: 'resolve', chainId, linkId: 'link:first' }),
    context.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'resolution-order-invalid' } });
  const afterThird = resolve(passed).value;
  expect(afterThird.chain!.links.map(entry => entry.status)).toEqual(['pending', 'pending', 'resolved']);
  const afterSecond = resolve(afterThird).value;
  expect(afterSecond.chain!.links.map(entry => entry.status)).toEqual(['pending', 'resolved', 'resolved']);
  const after = close(resolve(afterSecond).value);
  expect(after.chain).toBeNull();
  expect(after.window?.kind).toBe('afterChain');
  expectBoardDecodes(after);
  expect(applyNode(first, { ...second, premises: [] }, context.catalog)).toMatchObject({ ok: false });
  const collision = { ...second, premises: [...second.premises, ...second.premises] };
  expect(applyNode(first, collision, context.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'premise-card-invalid' } });
  expect(first.assumptions).toEqual([]);
  expect(first.cards.some(card => card.instanceId === 'instance:second')).toBe(false);
});

it.each(['activationNegated', 'effectNegated', 'instanceNegated', 'destroyed'] as const)(
  'distinguishes %s at resolution and preserves the source location and costs', mode => {
    const { state, source } = summonStarter();
    const first = activation(state, 'first', source);
    const deck = state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
    const results: CardOutcome[] = ['one', 'two', 'three'].map(key => ({
      kind: 'unknown', resultId: `instance:${key}`, candidates: deck }));
    const activationCost = clause('cost', 'activation', { kind: 'banishTop', face: 'down', player: 'self', results },
      { kind: 'payLifePoints', player: 'self', amount: 500 });
    const paid = commit(state, { ...first, clauses: [activationCost] }).value;
    const two = commit(paid, response(paid, 'second')).value;
    const entry = { instanceId: source.instanceId, occurrenceId: source.location.occurrenceId };
    const operations: Record<typeof mode, ClauseOutcome['operations'][number]> = {
      activationNegated: { kind: 'negateActivation', linkId: 'link:first' },
      effectNegated: { kind: 'negateEffect', linkId: 'link:first' },
      instanceNegated: { kind: 'negateInstance', occurrence: entry, duration: 'endOfTurn' },
      destroyed: move(source, graveyard, 'destroy', 'effect'),
    };
    const waiting = resolve(pass(two), [clause('response', 'resolution', operations[mode])]).value;
    const isDestroyed = mode === 'destroyed';
    const status = isDestroyed || mode === 'instanceNegated' ? 'pending' : mode;
    expect(waiting.chain?.links[0].status).toBe(status);
    expect(waiting.negatedEffects).toHaveLength(mode === 'instanceNegated' ? 1 : 0);
    expect(waiting.cards.find(card => card.instanceId === source.instanceId)?.location)
      .toEqual(isDestroyed ? graveyard : source.location);
    const recruit = waiting.cards.find(card => card.location.zone === 'hand' && card.owner === 'self')!;
    const applied = { ...clause('recruit', 'resolution', summon(recruit, monster(recruit, 1), 'special')),
      choices: [{ kind: 'cards' as const, choiceKey: 'recruit', cards: [recruit.instanceId] }] };
    if (isDestroyed) {
      expect(applyNode(waiting, step(waiting, 'node:contradiction', { kind: 'resolve', chainId,
        linkId: 'link:first' }, { clauses: [skipped('link-effect-negated')] }), context.catalog))
        .toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
    }
    const code = { activationNegated: 'link-activation-negated', effectNegated: 'link-effect-negated',
      instanceNegated: 'instance-effects-negated', destroyed: '' }[mode];
    if (!isDestroyed) {
      expect(resolve(waiting).negation).toMatchObject({ code, detail: 'link:first',
        nodeId: 'node:resolve-link:first', reason: expect.any(String) });
      expect(applyNode(waiting, step(waiting, 'node:contradiction', { kind: 'resolve', chainId,
        linkId: 'link:first' }, { clauses: [applied] }), context.catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
    }
    const resolved = resolve(waiting, [isDestroyed ? applied : skipped(code)]);
    expect(resolved.resolution).toBe(isDestroyed ? 'normal' : mode);
    expect(resolved.clauses[0]).toMatchObject({ status: isDestroyed ? 'applied' : 'skipped',
      reason: expect.any(String) });
    const after = close(resolved.value);
    expect(after.cards.filter(card => card.location.zone === 'monster')
      .map(card => card.instanceId)).toEqual([isDestroyed ? recruit.instanceId : source.instanceId]);
    expect(after.players.self).toMatchObject({ lifePoints: 7500, remainingDeckCount: 1 });
    expect(after.cards.filter(card => card.location.zone === 'banished' && card.location.face === 'down')).toHaveLength(3);
    expectBoardDecodes(after);
    if (!isDestroyed) {
      const again = activation(after, 'again', source, 'self', 'chain:again');
      const waiting = pass(commit(after, again).value);
      expect(resolve(waiting).resolution).toBe(mode === 'instanceNegated' ? 'instanceNegated' : 'normal');
    }
  });

it('records a failed target clause and still applies an independent resolution clause', () => {
  const { source, state: summoned } = summonStarter();
  const state = pass(summoned);
  const card = context.catalog.cards.find(entry => entry.konamiId === effect.konamiId)!;
  const definition: EffectDefinition = { ...effect, timing: { phases: ['main1'], opportunity: 'open' },
    conditions: [], evidenceIds: [], usage: [], clauses: ['remove', 'independent', 'dependent'].map(key => ({
      key, isMandatory: true, phase: 'resolution', capability: 'supported', evidenceId: 'text',
      choices: key === 'independent' ? [{ kind: 'option', key: 'payment', optionKeys: ['pay'] }] : [],
      ...(key === 'dependent' && { requiresApplied: 'remove' }),
      action: key === 'remove'
        ? { kind: 'move', selector: { side: 'actor', zones: ['monster'] }, reason: 'destroy', cause: 'effect', to: 'graveyard' }
        : { kind: 'payLifePoints', amount: 100, payer: 'other' } })) };
  const select = { key: 'select', phase: 'activation', isMandatory: true, capability: 'supported', evidenceId: 'text',
    choices: [{ key: 'target', kind: 'targets', selector: { side: 'actor', zones: ['monster'] }, minimum: 1, maximum: 1 }],
    action: { kind: 'choose' } };
  const replyDefinition = { ...definition, effectKey: 'reply', timing: { phases: ['main1'], opportunity: 'response' },
    clauses: [{ key: 'cost', phase: 'activation', isMandatory: true, capability: 'supported', choices: [], evidenceId: 'text',
      action: { kind: 'move', selector: { side: 'actor', zones: ['hand'] }, reason: 'discard', cause: 'cost', to: 'graveyard' } },
      { key: 'destroy', phase: 'resolution', isMandatory: true, capability: 'supported', choices: [], evidenceId: 'text',
        action: { kind: 'move', selector: { side: 'other', zones: ['monster'] }, reason: 'destroy', cause: 'effect', to: 'graveyard' } }] };
  const decoded = decodeCatalog({ ...context.catalog, cards: [{ ...card, effects: [
    { ...definition, clauses: [select, ...definition.clauses] }, replyDefinition] }] });
  if (!decoded.ok) throw new Error(decoded.diagnostic.reason);
  const catalog = decoded.value;
  const first = activation(state, 'first', source);
  const choice = { kind: 'targets' as const, choiceKey: 'target', cards: [source.instanceId] };
  const payment = { kind: 'option' as const, choiceKey: 'payment', optionKey: 'pay' };
  expect(applyNode(state, { ...first, clauses: [{ ...clause('select', 'activation'), choices: [payment] }] },
    catalog)).toMatchObject({ ok: false, diagnostic: { code: 'clause-phase-invalid', path: ['clauses', 0, 'choices', 0] } });
  const one = commit(state, { ...first, clauses: [{ ...clause('select', 'activation'), choices: [choice] }] }, catalog).value;
  const reply = response(one, 'second');
  const two = commit(one, { ...reply, lifecycle: { ...reply.lifecycle,
    link: { ...reply.lifecycle.link, effect: { ...effect, effectKey: 'reply' } } } }, catalog).value;
  const waiting = resolve(pass(two), [clause('destroy', 'resolution', move(source, graveyard, 'destroy', 'effect'))], catalog).value;
  expect(waiting.cards.find(card => card.instanceId === source.instanceId)?.location).toEqual(graveyard);
  const failed: ClauseOutcome = { ...clause('remove', 'resolution'), status: 'failed', code: 'target-left-field',
    reason: '対象のカードがフィールドに存在しません。' };
  const independent = { ...clause('independent', 'resolution',
    { kind: 'payLifePoints', amount: 100, player: 'opponent' }), choices: [payment] };
  const dependentSkip: ClauseOutcome = { ...skipped('prerequisite-failed'), clauseKey: 'dependent',
    reason: '前の節を適用できませんでした。' };
  const result = resolve(waiting, [failed, independent, dependentSkip], catalog);
  expect(result.clauses.map(clause => clause.status)).toEqual(['failed', 'applied', 'skipped']);
  expect(result.value.players.opponent.lifePoints).toBe(7900);
  const dependent = { ...independent, clauseKey: 'dependent' };
  for (const clauses of [[failed, dependent], [dependent, failed], [dependent]]) {
    expect(applyNode(waiting, step(waiting, 'node:invalid', { kind: 'resolve', chainId, linkId: 'link:first' },
      { clauses }), catalog)).toMatchObject({ ok: false,
      diagnostic: { clauseKey: 'dependent', code: 'clause-outcome-invalid' } });
  }
});

it('introduces a hand trap after hidden outcomes reach the layout limit without resetting prior knowledge', () => {
  let state = openHistory();
  const deck = { zone: 'deck', player: 'self' } as const;
  const candidates = state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
  for (let i = 0; i < 6; i++) {
    const resultId: InstanceId = `instance:hidden-${i}`;
    state = valueOf(applyOperations(state, [
      { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates }] },
      move({ instanceId: resultId, location: hand }, deck, 'return', 'effect'),
      { kind: 'shuffle', player: 'self', outcome: 'unknown' },
    ], { ...context, evaluator: '6' }));
  }
  expect(state.limitedViews).toContain('actual');
  const first = commit(state, activation(state, 'first', state.cards[0])).value;
  const snapshot = structuredClone(first);
  const after = commit(first, response(first, 'new')).value;
  expect(after.limitedViews).toEqual(first.limitedViews);
  expect(after.cards.slice(0, first.cards.length)).toEqual(first.cards);
  expect(after.cards.at(-1)?.location).toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(first).toStrictEqual(snapshot);
  expectBoardDecodes(after);
});
