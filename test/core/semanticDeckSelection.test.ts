import { expect, it } from 'vitest';
import { applyOperations, confirmDeckSelection, decodeGameState, getLayouts, MAX_IDENTITY_LAYOUTS, type GameState, type InstanceId,
  type RecordedOperation } from '../../src/core';
import { scene } from '../moves/scene';
import { valueOf } from './helpers/branchRoute';

const setup = scene(undefined, [90006, 90006, 90008]);
const ids = setup.opening.remaining.main.map(card => card.instanceId);
const [first, second, other] = ids;
const deck = { zone: 'deck', player: 'self' } as const;
const hand = { zone: 'hand', player: 'self' } as const;
const resultId = 'instance:unknown';
const context = { nodeId: 'node:example', catalog: setup.catalog, evaluator: '6' } as const;
const draw = { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId, candidates: ids }] } as const;
const drawn = valueOf(applyOperations(setup.state, [draw], context));
const confirm = (state: GameState, ...cards: InstanceId[]) =>
  confirmDeckSelection(state, 'self', cards, setup.catalog, 'self', '6');

it('matches enumeration of the drawn name and all later reveals when selecting a representative', () => {
  // The three concrete histories are independent of the layout representation.
  const histories = ids.map(drawn => ({ drawn, remaining: ids.filter(id => id !== drawn) }));
  const name = (id: InstanceId) => id === other ? 'B' : 'A';
  for (const selected of ids) {
    const equivalent = ids.filter(id => name(id) === name(selected));
    const canSelect = histories.every(row => row.remaining.some(id => equivalent.includes(id)));
    expect(confirm(drawn, selected).ok).toBe(canSelect);
    if (!canSelect) continue;
    const selectedState = valueOf(confirm(drawn, selected));
    for (const view of ['actual', 'self', 'opponent'] as const) {
      const before = getLayouts(drawn, view);
      const after = getLayouts(selectedState, view);
      const names = (layouts: typeof before) => layouts.flatMap(layout => {
        const index = layout.bindings.findIndex(aliases => aliases.includes(resultId));
        return layout.domains[index].map(name);
      });
      expect(new Set(names(after))).toEqual(new Set(names(before)));
      if (view === 'opponent') expect(after).toEqual(before);
    }
    for (const toPlayer of ['self', 'opponent'] as const) {
      const reveals = ids.filter(observedInstanceId => applyOperations(selectedState, [
        { kind: 'reveal', card: { instanceId: resultId, location: hand }, toPlayer, observedInstanceId },
      ], context).ok);
      expect(reveals).toEqual(histories.filter(row => row.drawn !== selected).map(row => row.drawn));
    }
  }
  expect(confirm(drawn, first, second)).toMatchObject({ ok: false, status: '情報不足' });
});

it('recognizes interchangeable copies when one swapped layout spans several feasible layouts', () => {
  const [layout] = getLayouts(drawn, 'self');
  const partitions = layout.domains.flatMap((domain, slot) => domain.includes(first) ? [{
    ...layout, domains: layout.domains.map((row, i) => i === slot ? [first] : row.filter(id => id !== first)),
  }] : []);
  expect(partitions).toHaveLength(3);
  const state = valueOf(decodeGameState({ ...drawn, layouts: { ...drawn.layouts!, self: partitions } }));
  expect(confirm(state, first).ok).toBe(true);
  expect(confirm(state, second).ok).toBe(true);
});

it('preserves every hidden layout when selecting a current slot and refuses a possible double use of it', () => {
  const slot = drawn.cards.find(card => card.location.zone === 'deck')!.instanceId;
  expect(valueOf(confirm(drawn, slot))).toBe(drawn);
  for (const pair of [[slot, first], [first, slot]]) {
    expect(confirm(drawn, ...pair)).toMatchObject({ ok: false, status: '情報不足' });
  }
});

it('distinguishes a reserved copy, a copy named by a pending target, and a known top card', () => {
  const reserved = { ...drawn, reserved: [first] };
  const link = { id: 'link:1', committedAt: 'node:1', chainId: 'chain:1', number: 1,
    actor: 'self', source: { instanceId: setup.opening.hand[0].card.instanceId, location: hand },
    effect: { kind: 'playerDescribed', domain: 'monster', konamiId: 90001,
      effectKey: 'instance:effect', revision: 'node:1', printedLabel: null } } as const;
  const targeted: GameState = { ...drawn, chain: { id: 'chain:1', links: [{ link, status: 'pending',
    activationChoices: [{ clauseKey: 'target', choices: [{ kind: 'targets', choiceKey: 'pick', cards: [first] }],
      targetLocations: [{ instanceId: first, location: deck }] }] }] } };
  for (const state of [reserved, targeted]) {
    for (const id of [first, second]) expect(confirm(state, id)).toMatchObject({ ok: false, status: '情報不足' });
  }
  const resolved: GameState = { ...targeted, chain: { ...targeted.chain!,
    links: targeted.chain!.links.map(row => ({ ...row, status: 'resolved', resolution: 'normal' })) } };
  for (const id of [first, second]) expect(confirm(resolved, id).ok).toBe(true);
  const order: RecordedOperation = { kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [first], unordered: [second, other], knownBottom: [] } };
  const after = valueOf(applyOperations(setup.state, [order, draw], context));
  expect(confirm(after, first).ok).toBe(false);
  expect(confirm(after, second)).toMatchObject({ ok: false, status: '情報不足' });
  const { self } = setup.state.players;
  const told: GameState = { ...setup.state, players: { ...setup.state.players, self: { ...self,
    deckKnowledgeByViewer: { ...self.deckKnowledgeByViewer, self: order.order } } } };
  const known = valueOf(applyOperations(told, [draw], context));
  expect(valueOf(confirm(known, second))).toBe(known);
});

it('does not use one retained layout as proof after compaction', () => {
  const names = Array.from({ length: MAX_IDENTITY_LAYOUTS + 2 }, (_, index) => 91000 + index);
  const session = scene(undefined, names);
  const originals = session.opening.remaining.main.map(card => card.instanceId);
  const state = valueOf(applyOperations(session.state, [{ ...draw, results: [
    { kind: 'unknown', resultId, candidates: originals }] }], context));
  const initial = getLayouts(state, 'actual')[0];
  const slots = initial.orders.self.unordered;
  const handIndex = state.cards.findIndex(row => row.instanceId === resultId);
  const alternatives = originals.map((drawnId, i) => {
    const top = slots[i % slots.length];
    const domains = initial.domains.map((row, index) =>
      index === handIndex ? [drawnId] : row.filter(id => id !== drawnId));
    return { ...initial, domains, orders: { ...initial.orders, self: {
      knownTop: [top], unordered: slots.filter(other => other !== top), knownBottom: [],
    } } };
  });
  expect(alternatives.length).toBeGreaterThan(MAX_IDENTITY_LAYOUTS);
  const bounded = valueOf(decodeGameState({ ...state, layouts: { ...state.layouts!,
    actual: alternatives, self: alternatives } }));
  expect(bounded.limitedViews).toEqual(expect.arrayContaining(['self', 'actual']));
  expect(getLayouts(bounded, 'actual')).toHaveLength(1);
  const id = originals[1];
  expect(getLayouts(bounded, 'actual')[0].domains[handIndex]).not.toContain(id);
  expect(confirm(bounded, id)).toMatchObject({ ok: false, status: '情報不足' });
});
