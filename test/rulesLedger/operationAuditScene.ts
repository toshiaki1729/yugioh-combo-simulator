import { expect } from 'vitest';
import { applyOperations, type GameState, type OperationContext, type RecordedOperation } from '../../src/core';
import { catalog } from '../moves/scene';

export const operationFrame = { catalog, nodeId: 'node:operations-audit', actor: 'self',
  phase: 'resolution', evaluator: '7' } satisfies OperationContext;

export function preview(state: GameState, operations: readonly RecordedOperation[],
  context: Partial<OperationContext> = {}) {
  const before = structuredClone(state);
  const result = applyOperations(state, operations, { ...operationFrame, ...context });
  expect(state).toEqual(before);
  return result;
}
