import { expect, it } from 'vitest';
import { applyNode, type Condition, type InstanceId, type Player } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, readMoveDraft, startMoveDraft, type DraftQuestion,
  type DraftRequest, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm } from '../moves/chainScene';
import { clause, definition, select, selectorChoice, withEffects } from '../moves/draftScene';
import { play } from '../moves/routeChoices';
import { activationDraft, directNode, expectDirectRefusal, fieldMonster,
  normal, prepareCard, resolution, spellTrapActivation } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

const sentToGraveyard: Condition = { kind: 'moved', from: ['monster'],
  to: { side: 'actor', zones: ['graveyard'], relation: 'effectSource' } };
const onSummon: Condition = { kind: 'summoned', methods: ['normal'],
  selector: { side: 'actor', zones: ['monster'], relation: 'effectSource' } };

function trigger(konamiId: number, obligation: 'mandatory' | 'optional', condition: Condition) {
  return definition([], { konamiId, timing: { phases: ['main1'], opportunity: 'trigger' },
    conditions: [condition], activationContract: {
      obligation, requirement: { kind: 'none' }, evidenceIds: ['evidence'],
    } });
}

function review(route: RouteSession, request: DraftRequest, answer: (question: DraftQuestion) =>
  ReturnType<typeof select>) {
  let draft = startMoveDraft(request);
  while (true) {
    const read = readMoveDraft(route, draft);
    if (read.kind === 'refusal') throw Error(JSON.stringify(read.diagnostic));
    const prompt = read.kind === 'question' ? read.question : read.optionalQuestion;
    if (!prompt) throw Error('Expected a trigger order');
    if (prompt.kind === 'triggerOrder') {
      const ordered = (...ids: InstanceId[]) => answerMoveDraft(draft, select(...ids.map(id =>
        prompt.candidates.find(row => row.card?.instanceId === id)!.id)));
      return { route, draft, ordered, prompt };
    }
    draft = answerMoveDraft(draft, prompt.kind === 'clauseStatus' ? select('apply') : answer(prompt));
  }
}

// ブラック・ホールによる同時破壊後、墓地に残った個体の発動順だけを検証する。
function destruction(first: 'mandatory' | 'optional', second?: 'mandatory' | 'optional',
  player: Player = 'self') {
  const monsters = { side: 'either', zones: ['monster'] } as const;
  const count = second ? 2 : 1;
  const placement = spellTrapActivation(90002, 'hand', 'open');
  const spell = { ...placement, requiresSourceCleanup: true, clauses: [...placement.clauses,
    clause('destroy', { kind: 'move', cause: 'effect', reason: 'destroy',
      to: 'graveyard', selector: monsters }, { phase: 'resolution',
      choices: [{ ...selectorChoice('all', monsters, count), minimum: count }] })] };
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), spell,
    trigger(90001, first, sentToGraveyard),
    ...(second ? [trigger(90006, second, sentToGraveyard)] : []));
  const [left, right, source] = base.opening.hand.map(row => row.card.instanceId);
  const initial = prepareCard(base, left, fieldMonster(0));
  const field = second ? prepareCard(initial, right, fieldMonster(1, player)) : initial;
  const active = confirm(field, activationDraft(field, source));
  const action = review(active, resolution, () => second ? select(left, right) : select(left));
  return { ...action, left, right };
}

function verifyOrder(action: ReturnType<typeof review>, order: InstanceId[], invalid: InstanceId[]) {
  const { route, ordered, draft, prompt } = action;
  const before = structuredClone(route.state);
  if (prompt.minimum) {
    expect(commitMoveDraft(route, draft)).toMatchObject({ kind: 'question',
      question: { kind: 'triggerOrder', minimum: prompt.minimum } });
  }
  const waiting = confirm(route, ordered(...order));
  expect(replayAction(route, waiting)).toEqual(waiting.state);
  expect(replayAction(route, waiting, 'replay')).toEqual(waiting.state);
  const pending = waiting.state.pendingTriggers;
  expect(pending.map(row => row.source.instanceId)).toEqual(order);
  const refused = commitMoveDraft(route, ordered(...invalid));
  expect(refused.kind).toBe('refusal');
  expect(route.state).toEqual(before);

  const nodes = waiting.nodes.slice(route.nodes.length);
  const state = nodes.slice(0, -1).reduce((state, { executable }) =>
    valueOf(applyNode(state, executable, route.catalog)), route.state);
  const node = nodes.at(-1)!.executable;
  if (node.lifecycle.kind !== 'closeChain' && node.lifecycle.kind !== 'procedure') {
    throw Error('Expected an order on the window opener');
  }
  const triggerOrder = invalid.map(id => pending.find(row => row.source.instanceId === id)!);
  expectDirectRefusal({ ...route, state }, { ...node, lifecycle: { ...node.lifecycle, triggerOrder } },
    'trigger-order-invalid');
  if (prompt.minimum) {
    const { triggerOrder: _, ...lifecycle } = node.lifecycle;
    expectDirectRefusal({ ...route, state }, { ...node, lifecycle }, 'trigger-order-invalid');
  }

  let current = waiting;
  for (const { source } of pending) {
    const window = current.state.window!;
    const passer = current.state.chain?.links.at(-1)?.link.actor ?? 'opponent';
    expectDirectRefusal(current, directNode(current.state, { kind: 'pass', window }, passer),
      'trigger-order-invalid');
    const actor = 'player' in source.location ? source.location.player! : 'self';
    const next = confirm(current, activationDraft(current, source.instanceId, actor));
    expect(replayAction(current, next)).toEqual(next.state);
    current = next;
  }
  expect(current.state.chain!.links.map(row => row.link.source.instanceId)).toEqual(order);
  expect(current.state.pendingTriggers).toEqual([]);
}

it('[B20] orders mandatory before public optional and the turn player first within each group', () => {
  for (const [first, second, classes, minimum] of [
    ['optional', 'mandatory', ['otherMandatory', 'turnOptional'], 1],
    ['mandatory', 'mandatory', ['turnMandatory', 'otherMandatory'], 2],
    ['optional', 'optional', ['turnOptional', 'otherOptional'], 0],
  ] as const) {
    const action = destruction(first, second, 'opponent');
    const { left, right, prompt } = action;
    expect(prompt.minimum).toBe(minimum);
    expect(prompt.candidates.map(row => row.triggerClass)).toEqual(classes);
    const order = first === second ? [left, right] : [right, left];
    verifyOrder(action, order, [...order].reverse());
    if (second === 'mandatory') verifyOrder(action, order, [left]);
  }
});

it('[B20.WithinPlayerMandatory] requires both Sangan and Witch in either order after simultaneous destruction', () => {
  const action = destruction('mandatory', 'mandatory');
  const { left, right } = action;
  verifyOrder(action, [left, right], [left]);
  verifyOrder(action, [right, left], [right]);
});

it('[B20.MandatoryOmission] [B21.MandatoryWhen] [C84.Filter.TriggerEligible] requires the only mandatory trigger after destruction, Normal Summon or a CL2 revival followed by a draw', () => {
  const destroyed = destruction('mandatory');
  verifyOrder(destroyed, [destroyed.left], []);
  const initial = withEffects(scene(), trigger(90001, 'mandatory', onSummon));
  const source = initial.opening.hand[0].card.instanceId;
  const summon = review(initial, normal, question => select(
    question.kind === 'source' ? source : 'monster/self/0'));
  verifyOrder(summon, [source], []);

  const draw = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })]);
  const revive = definition([clause('revive', { kind: 'summon', method: 'special',
    selector: { side: 'actor', zones: ['graveyard'] } }, { phase: 'resolution' })],
  { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const base = withEffects(scene([90001, 90006, 90007, 90002, 90003]), draw, revive,
    trigger(90007, 'mandatory', { ...onSummon, methods: ['special'] }));
  const [one, two, revived] = base.opening.hand.map(row => row.card.instanceId);
  const board = prepareCard(prepareCard(prepareCard(base, one, fieldMonster(0)),
    two, fieldMonster(1)), revived, { zone: 'graveyard', player: 'self' });
  const first = confirm(board, activationDraft(board, one));
  const second = confirm(first, activationDraft(first, two));
  const half = play(second, resolution, { slot: 2, cards: { revive: revived } });
  const drawReview = review(half, resolution, () => select('unknown'));
  verifyOrder(drawReview, [revived], []);
});
