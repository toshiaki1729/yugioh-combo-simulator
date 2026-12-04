import { expect, it } from 'vitest';
import {
  applyNode, applyOperations, decodeExecutableNode, decodeRecordedOperation,
  isEvaluatorAtLeast, type ExecutableNode, type RecordedOperation,
} from '../../src/core';
import { commitBareProcedure } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, spellTrap } from '../moves/scene';
import { getUnauthorizedProcedures, prepareAuthoredNormal, prepareVerdictProcedures } from './verdictProcedureScene';

const { route, normal, trapSet } = prepareVerdictProcedures();

function withFirstOperation(node: ExecutableNode, operation: RecordedOperation): ExecutableNode {
  if (operation.kind === 'usage') throw new Error('Expected a clause operation');
  return { ...node, clauses: [{ ...node.clauses[0], operations: [operation] }] };
}

it('confirms the closest legal controls for the whole-node authorization findings', () => {
  const { route, controls: { normal, monsterSet, trapSet } } = getUnauthorizedProcedures();
  for (const [node, zone, face, normalSummonsRemaining] of [
    [normal, 'monster', 'up', 0], [monsterSet, 'monster', 'down', 0],
    [trapSet, 'spellTrap', 'down', 1],
  ] as const) {
    const operation = node.clauses[0].operations[0];
    if (operation.kind !== 'summon' && operation.kind !== 'move') throw new Error('Expected field entry');
    const before = structuredClone(route.state);
    const decoded = valueOf(decodeExecutableNode(JSON.parse(JSON.stringify(node))));
    const value = valueOf(applyNode(route.state, decoded, route.catalog));
    expect(value.cards.find(card => card.instanceId === operation.card.instanceId)?.location)
      .toMatchObject({ zone, face });
    expect(value.players.self.normalSummonsRemaining).toBe(normalSummonsRemaining);
    expect(value.players.self.remainingDeckCount).toBe(before.players.self.remainingDeckCount);
    expect(route.state).toEqual(before);
  }
});

it('records the legal attack-position control for the authored-procedure finding', () => {
  const { prepared, record } = prepareAuthoredNormal();
  const before = structuredClone(prepared.state);
  const result = applyNode(prepared.state, record.executable, prepared.catalog);
  expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(valueOf(result).cards.find(card => card.instanceId === prepared.opening.hand[0].card.instanceId)?.location)
    .toMatchObject({ zone: 'monster', position: 'attack', face: 'up' });
  expect(record.historical.judgment.status).toBe('合法');
  expect(prepared.state).toEqual(before);
});

it('[V83.moveRules.checkReservedHandChoice.comparison.1] preserves the earlier hand reservation rule [V83.applyNode.evaluateNode.evaluator.1] [V83.moveRules.checkReservedHandChoice.checkReservedInstance.S8120dca6a7a0052d]', () => {
  const [handCard] = route.opening.hand;
  const state = { ...route.state, reserved: [handCard.card.instanceId] };
  const before = structuredClone(state);
  const node = { ...normal, versions: { ...normal.versions, evaluator: '3' } };
  expect(valueOf(applyNode(state, node, route.catalog, 'replay')).players.self.normalSummonsRemaining).toBe(0);
  for (const evaluator of ['4', '6', '7']) {
    expect(applyNode(state, { ...node, versions: { ...node.versions, evaluator } }, route.catalog, 'replay'))
      .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-hand-choice' } });
  }
  expect(applyNode(state, node, route.catalog)).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-hand-choice' },
  });
  expect(state).toEqual(before);
});

it('[V83.applyNode.reduceNode.failNode.1] rejects a foreign parent and a duplicate node ID', () => {
  const { state, catalog } = route;
  const before = structuredClone(state);
  const committed = valueOf(applyNode(state, normal, catalog));
  for (const [board, node] of [
    [state, { ...normal, parentId: 'node:other' as const }],
    [committed, { ...normal, parentId: normal.id }],
  ] as const) {
    const snapshot = structuredClone(board);
    expect(applyNode(board, node, catalog)).toMatchObject({ ok: false, status: 'ルール上不可能',
      judgment: { finding: { code: 'history-prefix-invalid', path: ['parentId'] } } });
    expect(board).toEqual(snapshot);
  }
  expect(state).toEqual(before);
});

it('[V83.applyNode.reduceNode.failNode.2] rejects a node recorded for another phase', () => {
  const { state, catalog } = route;
  const before = structuredClone(state);
  expect(applyNode(state, { ...normal, phase: 'main2' }, catalog)).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'history-phase-invalid', path: ['phase'] },
  });
  expect(state).toEqual(before);
});

it('[V83.applyNode.reduceNode.failOperation.1] refuses to start a procedure after either side reaches zero LP', () => {
  for (const player of ['self', 'opponent'] as const) {
    const state = { ...route.state, players: { ...route.state.players,
      [player]: { ...route.state.players[player], lifePoints: 0 } } };
    const before = structuredClone(state);
    expect(applyNode(state, normal, route.catalog)).toMatchObject({ ok: false, status: 'ルール上不可能',
      judgment: { finding: { code: 'duel-ended', path: ['lifecycle'] } } });
    expect(state).toEqual(before);
  }
});

it('[V83.advanceLifecycle.advanceLifecycle.failNode.3] checks the passed window [V83.advanceLifecycle.advanceLifecycle.failNode.5]', () => {
  const { catalog } = route;
  const state = valueOf(applyNode(route.state, normal, catalog));
  const window = state.window!;
  const pass: ExecutableNode = { ...normal, id: 'node:pass-control', parentId: normal.id,
    clauses: [], actor: 'opponent', lifecycle: { kind: 'pass', window } };
  expect(valueOf(applyNode(state, pass, catalog)).window).toBeNull();
  const before = structuredClone(state);
  expect(applyNode(state, { ...pass, lifecycle: { kind: 'pass', window: { ...window, id: 'window:other' } } },
    catalog)).toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: {
    code: 'window-mismatch', path: ['lifecycle', 'window'],
  } });
  expect(applyNode(state, { ...pass, actor: 'self' }, catalog)).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'pass-actor-invalid', path: ['actor'] },
  });
  expect(state).toEqual(before);
});

it('[V83.advanceLifecycle.advanceLifecycle.failNode.2] refuses to reuse a previously opened window', () => {
  const { catalog } = route;
  const set = valueOf(commitBareProcedure(route, {
    kind: 'spellTrapSet', card: route.opening.hand[3].card.instanceId, destination: spellTrap(0),
  }));
  const second = valueOf(commitBareProcedure(set, { kind: 'normal',
    card: route.opening.hand[0].card.instanceId, destination: monster(0), materials: [],
  }));
  const [pass, summon] = second.nodes.slice(set.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(set.state, pass, catalog));
  const before = structuredClone(state);
  if (summon.lifecycle.kind !== 'procedure') throw new Error('Expected procedure');
  expect(applyNode(state, summon, catalog).ok).toBe(true);
  expect(applyNode(state, { ...summon, lifecycle: {
    ...summon.lifecycle, opens: { kind: 'afterProcedure', id: set.state.window!.id },
  } }, catalog)).toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: {
    code: 'window-mismatch', path: ['lifecycle', 'opens'],
  } });
  expect(state).toEqual(before);
});

it('[V83.applySummon.checkSummon.failOperation.3] refuses to encode a Trap Set as a summon', () => {
  const { state, catalog } = route;
  const operation = trapSet.clauses[0].operations[0];
  if (operation.kind !== 'move' || operation.to.zone !== 'spellTrap') throw new Error('Expected Trap Set');
  expect(applyNode(state, trapSet, catalog).ok).toBe(true);
  const before = structuredClone(state);
  const wrong = withFirstOperation(trapSet, { kind: 'summon', method: 'normal', card: operation.card,
    to: operation.to, materials: [] });
  expect(decodeExecutableNode(wrong).ok).toBe(true);
  expect(applyNode(state, wrong, catalog)).toMatchObject({ ok: false, status: 'ルール上不可能',
    judgment: { finding: { code: 'summon-location-invalid', path: ['clauses', 0, 'operations', 0] } },
  });
  expect(state).toEqual(before);
});

it('[V83.applyOperations.applyDeclaration.failOperation.1] requires phase to preview a declaration', () => {
  const { state, catalog } = route;
  const before = structuredClone(state);
  const declaration = { kind: 'declareName', player: 'self', historyKey: 'test', konamiId: 90001 } as const;
  const frame = { nodeId: 'node:declare', catalog, actor: 'self' } as const;
  expect(applyOperations(state, [declaration], { ...frame, phase: 'activation' }).ok).toBe(true);
  expect(applyOperations(state, [declaration], frame)).toMatchObject({
    ok: false, status: '自動判定未対応', diagnostic: { code: 'operation-unsupported', path: ['operations', 0] },
  });
  expect(state).toEqual(before);
});

it('[V83.applyOperations.reduceOperation.failOperation.3] keeps unknown operation tags outside decoded routes', () => {
  const malformed = { kind: 'freeDraw' };
  expect(decodeRecordedOperation(malformed)).toMatchObject({ ok: false,
    diagnostic: { code: 'invalid-choice', path: ['kind'] },
  });
  const { state, catalog } = route;
  const before = structuredClone(state);
  expect(applyOperations(state, [malformed as unknown as RecordedOperation], {
    nodeId: 'node:unknown', catalog, actor: 'self', phase: 'procedure',
  })).toMatchObject({ ok: false, status: '自動判定未対応',
    diagnostic: { code: 'operation-unsupported', path: ['operations', 0] },
  });
  expect(state).toEqual(before);
});

it('[V83.history.isEvaluatorAtLeast.comparison.1] compares evaluator numbers across the cutoff', () => {
  expect([isEvaluatorAtLeast('6', '7'), isEvaluatorAtLeast('7', '7'), isEvaluatorAtLeast('10', '7')])
    .toEqual([false, true, true]);
});
