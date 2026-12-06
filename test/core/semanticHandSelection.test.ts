import { expect, it } from 'vitest';
import { applyOperations, confirmHiddenSelection, getLayouts, type GameState, type InstanceId,
  type Player, type RecordedOperation } from '../../src/core';
import { scene } from '../moves/scene';
import { valueOf } from './helpers/branchRoute';

const hand = { zone: 'hand', player: 'self' } as const;
const deck = { zone: 'deck', player: 'self' } as const;
const resultId = 'instance:hand-result';
function example(names: number[]) {
  const session = scene(undefined, names);
  const ids = session.opening.remaining.main.map(card => card.instanceId);
  const apply = (state: GameState, ...operations: RecordedOperation[]) => applyOperations(state,
    operations, { nodeId: 'node:observation', catalog: session.catalog, evaluator: '6' });
  const draw: RecordedOperation = { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates: ids }] };
  const drawn = valueOf(apply(session.state, draw));
  const confirm = (state: GameState, ...ids: InstanceId[]) =>
    confirmHiddenSelection(state, ids.map(() => hand), ids, session.catalog, 'self', '6');
  return { session, ids, apply, drawn, confirm };
}

it('agrees with both concrete two-copy draws for interchangeable, reserved, targeted and double selections', () => {
  const { session, ids, confirm, drawn } = example([90006, 90006]);
  const [first] = ids;
  const link = { id: 'link:target', chainId: 'chain:target', committedAt: 'node:target', number: 1,
    actor: 'self', source: { instanceId: session.opening.hand[0].card.instanceId, location: hand },
    effect: { kind: 'playerDescribed', domain: 'monster', konamiId: 90001,
      effectKey: 'instance:ability', revision: 'node:target', printedLabel: null } } as const;
  const targeted: GameState = { ...drawn, chain: { id: link.chainId, links: [{ link, status: 'pending',
    activationChoices: [{ clauseKey: 'target', choices: [{ kind: 'targets', choiceKey: 'chosen', cards: [first] }],
      targetLocations: [{ instanceId: first, location: deck }] }] }] } };
  const histories = ids.map(drawnId => [drawnId]);
  for (const [state, distinguished] of [[drawn, false], [{ ...drawn, reserved: [first] }, true], [targeted, true]] as const) {
    for (const id of ids) {
      const supported = histories.every(hand => hand.some(copy => !distinguished || copy === id));
      expect(confirm(state, id).ok).toBe(supported);
    }
    expect(confirm(state, ...ids).ok).toBe(false);
  }
});

it('accepts a known search and a reveal to the selector, and refuses a reveal only to the other player', () => {
  const { session, ids: [, b], confirm, drawn, apply } = example([90006, 90008]);
  const search: RecordedOperation = { kind: 'move', card: { instanceId: b, location: deck },
    to: hand, cause: 'effect', reason: 'addToHand' };
  expect(confirm(valueOf(apply(session.state, search)), b).ok).toBe(true);
  for (const toPlayer of ['self', 'opponent'] as const) {
    const observed = valueOf(apply(drawn, { kind: 'reveal', card: { instanceId: resultId, location: hand },
      observedInstanceId: b, toPlayer }));
    const selected = confirmHiddenSelection(observed, [hand], [b], session.catalog, 'opponent', '6');
    expect(selected.ok).toBe(toPlayer === 'opponent');
  }
});

it('keeps both unrelated names possible for a later draw after choosing either representative in hand', () => {
  const { session, ids, confirm, drawn, apply } = example([90006, 90006]);
  const [b, c] = session.opening.hand.slice(2, 4).map(row => row.card.instanceId);
  const secondId = 'instance:another-result';
  const move = (instanceId: InstanceId): RecordedOperation => ({ kind: 'move', cause: 'effect', reason: 'return',
    card: { instanceId, location: hand }, to: deck });
  const board = valueOf(apply(drawn, move(b), move(c), { kind: 'shuffle', player: 'self', outcome: 'unknown' },
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: secondId, candidates: [...ids, b, c] }] }));
  expect(confirm(board, ...ids)).toMatchObject({ ok: false, status: '情報不足' });
  const canObserve = (state: GameState, observedInstanceId: InstanceId, toPlayer: Player) => apply(state,
    { kind: 'reveal', card: { instanceId: secondId, location: hand }, observedInstanceId, toPlayer }).ok;
  for (const id of ids) {
    const chosen = valueOf(confirm(board, id));
    expect(getLayouts(chosen, 'opponent')).toEqual(getLayouts(board, 'opponent'));
    for (const name of [b, c]) for (const viewer of ['self', 'opponent'] as const) {
      expect(canObserve(board, name, viewer)).toBe(true);
      expect(canObserve(chosen, name, viewer)).toBe(true);
    }
  }
});

it('rejects both orders when a result and its original denote one physical card', () => {
  const { session, ids: [original], drawn } = example([90006]);
  for (const origin of [deck, hand]) {
    for (const first of [true, false]) {
      const origins = first ? [hand, origin] : [origin, hand];
      const ids: InstanceId[] = first ? [resultId, original] : [original, resultId];
      expect(confirmHiddenSelection(drawn, origins, ids, session.catalog, 'self', '6').ok).toBe(false);
    }
  }
});
