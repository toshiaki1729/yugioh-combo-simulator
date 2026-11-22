import { expect } from 'vitest';
import {
  applyOperations, createFieldOccurrenceId, decodeCatalog, decodeRecordedOperation,
} from '../../../src/core';
import type {
  CardAttributes, GameState, HandCardChoice, LocatedCard, Location, MoveCause, MoveReason,
  OperationContext, RecordedOperation, SummonMethod,
} from '../../../src/core';
import { fullDeck, start } from './openingDecks';

const attributes: [number, CardAttributes][] = [
  [12749, { kinds: ['monster'], monsterTypes: ['effect'] }],
  [12789, { kinds: ['monster'], monsterTypes: ['xyz', 'effect'] }],
  [90001, { kinds: ['monster'], monsterTypes: ['effect'] }],
  [90002, { kinds: ['monster'], monsterTypes: ['pendulum'] }],
  [90003, { kinds: ['spell'] }],
  [90101, { kinds: ['monster'], monsterTypes: ['xyz'] }],
];
const catalog = decodeCatalog({
  evidence: [], cards: attributes.map(([konamiId, attributes]) => ({
    konamiId, name: String(konamiId), aliases: [], effects: [], attributes, evidenceIds: [], revision: '1',
  })),
});
if (!catalog.ok) throw new Error(catalog.diagnostic.reason);
export const context: OperationContext = { catalog: catalog.value, nodeId: 'node:example' };

export function specify(choices: HandCardChoice[]) {
  return { method: 'specified', id: 'opening', hand: choices.map(card => ({ card, use: 'available' as const })) } as const;
}

export function openBoard() {
  const choices = [90001, 90001, 90002, 90002, 90003].map(konamiId => ({ kind: 'card' as const, konamiId }));
  return start(fullDeck, specify(choices)).state;
}

export function monster(card: LocatedCard, slot = 0, entryIndex = 0) {
  return { zone: 'monster', player: 'self', controller: 'self', slot, face: 'up', position: 'attack',
    occurrenceId: createFieldOccurrenceId(context.nodeId, entryIndex, card.instanceId) } as const;
}

export const hand = { zone: 'hand', player: 'self' } as const;
export const graveyard = { zone: 'graveyard', player: 'self' } as const;
export const faceUpExtra = { zone: 'extra', player: 'self', face: 'up' } as const;

export function move<T extends Location, R extends MoveReason>(card: LocatedCard, to: T, reason: R, cause: MoveCause) {
  return { kind: 'move', card: { instanceId: card.instanceId, location: card.location }, to, reason, cause } as const;
}

type Summon = Extract<RecordedOperation, { kind: 'summon' }>;
export function summon<M extends SummonMethod>(card: LocatedCard, to: Summon['to'], method: M, materials: Summon['materials'] = []) {
  return { kind: 'summon', card: { instanceId: card.instanceId, location: card.location }, to, method, materials } as const;
}

export function apply(state: GameState, ...operations: RecordedOperation[]) {
  const result = applyOperations(state, operations, context);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.value;
}

export function expectFailure(state: GameState, operations: RecordedOperation[], code: string,
  status = 'ルール上不可能', index = 0) {
  const original = structuredClone(state);
  const result = applyOperations(state, operations, context);
  expect(result).toMatchObject({ ok: false, status, diagnostic: { code, nodeId: context.nodeId } });
  if (result.ok) throw new Error('expected a diagnostic');
  expect(result.diagnostic.path.slice(0, 2)).toEqual(['operations', index]);
  expect(result.diagnostic.detail).toBeTruthy();
  expect(result.diagnostic.reason).toMatch(/[ぁ-ん]/u);
  expect(state).toStrictEqual(original);
  return result.diagnostic;
}

export function decodeOperation(operation: RecordedOperation) {
  const decoded = decodeRecordedOperation(JSON.parse(JSON.stringify(operation)));
  if (!decoded.ok) throw new Error(decoded.diagnostic.reason);
  return decoded.value;
}
