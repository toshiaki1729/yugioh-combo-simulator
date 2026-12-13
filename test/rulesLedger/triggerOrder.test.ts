import { expect, it } from 'vitest';
import { checkResponseWindow, type Condition } from '../../src/core';
import { startMoveDraft } from '../../src/moves';
import { confirm, inspectAction, orderTriggers } from '../moves/chainScene';
import { clause, definition, select, withEffects } from '../moves/draftScene';
import { replayAction, scene } from './basicAuditScene';
import { activation, activationDraft, directActivation, directNode, expectDirectRefusal,
  expectDraftRefusal, fieldMonster, normal, prepareCard, resolution } from './activationAuditScene';

it.each([false, true])(
  '[B20.WithinPlayer] preserves the player’s chosen order for two eligible public optional triggers (reverse=%s)',
  reverse => {
    const onSummon: Condition = { kind: 'summoned', selector: {
      zones: ['monster'], side: 'actor', relation: 'effectSource',
    }, methods: ['normal'] };
    const timing = { phases: ['main1'], opportunity: 'trigger' } as const;
    // どちらも同じ通常召喚で発動できる、別々の効果。
    const first = definition([clause('draw-one', { kind: 'draw', count: 1 }, { phase: 'resolution' })],
      { timing, conditions: [onSummon], effectKey: 'first' });
    const second = definition([clause('draw-two', { kind: 'draw', count: 1 }, { phase: 'resolution' })],
      { timing, conditions: [onSummon], effectKey: 'second' });
    const base = withEffects(scene(), first, second);
    const source = base.opening.hand[0].card.instanceId;
    const action = inspectAction(base, normal, question =>
      select(question.kind === 'source' ? source : 'monster/self/0'));
    if (action.read.kind !== 'complete') throw Error('Expected trigger order');
    const candidates = action.read.optionalQuestion!.candidates;
    const ordered = reverse ? [second, first] : [first, second];
    const ids = ordered.map(effect => candidates.find(row => row.effect?.effectKey === effect.effectKey)!.id);
    const waiting = confirm(base, { ...action.draft, answers: [...action.draft.answers, select(...ids)] });
    expect(replayAction(base, waiting)).toEqual(waiting.state);
    expect(waiting.state.pendingTriggers.map(row => row.effect.effectKey))
      .toEqual(ordered.map(effect => effect.effectKey));
    expectDirectRefusal(waiting, directActivation(waiting.state, source, ordered[1]), 'trigger-order-invalid');
    const one = confirm(waiting, startMoveDraft(activation));
    const two = confirm(one, startMoveDraft(activation));
    expect(replayAction(waiting, two)).toEqual(two.state);
    expect(two.state.chain?.links.map(row => row.link.effect.effectKey))
      .toEqual(ordered.map(effect => effect.effectKey));
  });

it('[B20.QueuedPass] blocks passing, an unrelated response, and the response query while a public trigger is pending', () => {
  const timing = { phases: ['main1'], opportunity: 'trigger' } as const;
  const trigger = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })], {
    timing, conditions: [{ kind: 'summoned', selector: { zones: ['monster'], side: 'actor',
      relation: 'effectSource' }, methods: ['normal'] }],
  });
  const quick = definition([], { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'response' } });
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), trigger, quick);
  const [source, other] = base.opening.hand.map(row => row.card.instanceId);
  const initial = prepareCard(base, other, fieldMonster(0, 'opponent'));
  const action = inspectAction(initial, normal, question =>
    select(question.kind === 'source' ? source : 'monster/self/0'));
  const queued = orderTriggers(initial, action, source);
  expect(replayAction(initial, queued)).toEqual(queued.state);
  expect(queued.state.pendingTriggers).toHaveLength(1);
  const window = queued.state.window!;
  expect(checkResponseWindow(queued.state, window, 'opponent', queued.catalog))
    .toMatchObject({ diagnostic: { code: 'trigger-order-invalid' } });
  expectDraftRefusal(queued, activationDraft(queued, other, 'opponent'), 'trigger-pending');
  expectDirectRefusal(queued, directActivation(queued.state, other, quick, 'opponent'), 'trigger-order-invalid');
  expectDirectRefusal(queued, directNode(queued.state, { kind: 'pass', window }, 'opponent'),
    'trigger-order-invalid');

  const committed = confirm(queued, startMoveDraft(activation));
  expect(replayAction(queued, committed)).toEqual(committed.state);
  expect(committed.state.pendingTriggers).toEqual([]);
  expect(checkResponseWindow(committed.state, committed.state.window!, 'opponent', committed.catalog))
    .toBeUndefined();
  const replied = confirm(committed, activationDraft(committed, other, 'opponent'));
  expect(replayAction(committed, replied)).toEqual(replied.state);
  expect(replied.state.chain?.links).toHaveLength(2);
  const finished = confirm(replied, startMoveDraft(resolution));
  expect(finished.nodes[replied.nodes.length].executable.lifecycle.kind).toBe('pass');
});
