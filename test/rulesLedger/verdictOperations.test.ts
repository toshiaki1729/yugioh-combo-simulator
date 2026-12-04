import { expect, it } from 'vitest';
import { applyNode, applyOperations, type OperationContext, type RecordedOperation } from '../../src/core';
import { commitBareProcedure } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, spellTrap } from '../moves/scene';
import { prepareVerdictProcedures } from './verdictProcedureScene';

const { route, normal, trapSet } = prepareVerdictProcedures();
const frame: OperationContext = { catalog: route.catalog, nodeId: normal.id, actor: 'self', phase: 'procedure' };
const trap = trapSet.clauses[0].operations[0];
if (trap.kind !== 'move' || trap.to.zone !== 'spellTrap') throw new Error('Expected a Trap Set');
const spellTrapPlacement = trap.to;
const draw: RecordedOperation = { kind: 'draw', player: 'self',
  results: [{ kind: 'specified', instanceId: route.opening.remaining.main[0].instanceId }] };

it('[V83.takeDeckTop.takeResults.failOperation.1] checks empty and overlong draw counts at operation preview', () => {
  const before = structuredClone(route.state);
  expect(applyOperations(route.state, [draw], frame)).toMatchObject({
    ok: true, value: { players: { self: { remainingDeckCount: 1 } } },
  });
  for (const repeats of [0, 3]) {
    expect(applyOperations(route.state, [{ ...draw, results: Array(repeats).fill(draw.results[0]) }], frame))
      .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: {
        code: 'deck-count-invalid', path: ['operations', 0, 'results'],
      } });
  }
  expect(route.state).toEqual(before);
});

it('[V83.takeDeckTop.takeUnregisteredDraw.failDeckOperation.1] separates an unnamed opponent draw from a claimed identity', () => {
  const before = structuredClone(route.state);
  const unknown: RecordedOperation = { kind: 'draw', player: 'opponent', results: [
    { kind: 'unknown', resultId: 'instance:drawn-opponent', candidates: [], owner: 'opponent' },
  ] };
  const preview = { ...frame, phase: 'resolution' as const };
  expect(applyOperations(route.state, [unknown], preview)).toMatchObject({
    ok: true, value: { cards: expect.arrayContaining([expect.objectContaining({
      owner: 'opponent', location: { zone: 'hand', player: 'opponent' },
    })]) },
  });
  for (const result of [
    { kind: 'specified', instanceId: 'instance:a' },
    { ...unknown.results[0], candidates: ['instance:a'] },
    { ...unknown.results[0], owner: 'self' },
  ] as const) {
    expect(applyOperations(route.state, [{ ...unknown, results: [result] }, draw], preview))
      .toMatchObject({ ok: false, status: '情報不足', diagnostic: {
        code: 'deck-size-unknown', path: ['operations', 0, 'results', 0],
      } });
  }
  expect(route.state).toEqual(before);
});

it('[V83.applyOperations.applyPayment.failOperation.1] refuses invalid LP payment amounts before committing the preview', () => {
  const before = structuredClone(route.state);
  const payment = { kind: 'payLifePoints', player: 'self', amount: 1 } as const;
  const lifePoints = route.state.players.self.lifePoints;
  expect(applyOperations(route.state, [payment], { ...frame, phase: 'activation' }))
    .toMatchObject({ ok: true, value: { players: { self: { lifePoints: lifePoints - 1 } } } });
  for (const amount of [0, -1, 0.5, lifePoints + 1]) {
    expect(applyOperations(route.state, [{ ...payment, amount }], { ...frame, phase: 'activation' }))
      .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: {
        code: 'life-point-payment-invalid', path: ['operations', 0, 'amount'],
      } });
  }
  expect(route.state).toEqual(before);
});

it('[V83.relocateCard.checkPlacement.failPlacement.1] rejects a Set outside the available field slots [V83.operationMessages.failPlacement.failOperation.1]', () => {
  const before = structuredClone(route.state);
  expect(applyNode(route.state, trapSet, route.catalog).ok).toBe(true);
  const offBoard = { ...spellTrapPlacement, slot: 5 };
  const proposal = { ...trapSet, clauses: [{ ...trapSet.clauses[0],
    operations: [{ kind: 'move', reason: 'place', cause: 'rule', card: trap.card, to: offBoard } as const],
  }] };
  expect(applyNode(route.state, proposal, route.catalog)).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'field-slot-invalid', path: ['clauses', 0, 'operations', 0, 'to'] },
  });
  expect(commitBareProcedure(route, { kind: 'spellTrapSet', card: trap.card.instanceId,
    destination: spellTrap(5),
  })).toMatchObject({ ok: false });
  expect(route.state).toEqual(before);
});

it('[V83.relocateCard.checkPlacement.failOperation.1] rejects a summon into an occupied monster slot', () => {
  const { catalog, opening } = route;
  const first = valueOf(commitBareProcedure(route, { kind: 'normal', card: opening.hand[0].card.instanceId,
    destination: monster(0), materials: [],
  }));
  const preparedState = { ...first.state, players: { ...first.state.players,
    self: { ...first.state.players.self, normalSummonsRemaining: 1 },
  } };
  const prepared = { ...first, state: preparedState };
  const available = { kind: 'normal', card: opening.hand[1].card.instanceId,
    destination: monster(1), materials: [] } as const;
  const [pass, recorded] = valueOf(commitBareProcedure(prepared, available)).nodes.slice(-2)
    .map(row => row.executable);
  const state = valueOf(applyNode(preparedState, pass, catalog));
  const summon = recorded.clauses[0].operations[0];
  if (summon.kind !== 'summon' || summon.to.zone !== 'monster') throw new Error('Expected a Main Zone summon');
  const wrong = { ...recorded, clauses: [{ ...recorded.clauses[0],
    operations: [{ ...summon, to: { ...summon.to, slot: 0 } }],
  }] };
  const before = structuredClone(state);
  expect(applyNode(state, recorded, catalog).ok).toBe(true);
  expect(applyNode(state, wrong, catalog)).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'field-slot-occupied' },
  });
  expect(commitBareProcedure(prepared, { ...available, destination: monster(0) }))
    .toMatchObject({ ok: false, diagnostic: { code: 'field-slot-occupied' } });
  expect(state).toEqual(before);
});
