import type { InstanceId } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import type { RecordedOperation } from '../operations/operations';
import type { GameState } from './gameState';
import { resolveRecordedReference } from './recordedCards';

/** 訂正中の観測を通常の盤面の項目と分ける。 */
export const recordedUseObserver = Symbol('recorded-use-observer');
/** 訂正した操作の直前に存在した参照を記録する。 */
export const operationBoundaryObserver = Symbol('operation-boundary-observer');
type Reference = ReturnType<typeof resolveRecordedReference>;

/** 訂正の試算にだけ持たせる参照の観測先。保存する盤面には含めない。 */
export type ObservedReferenceState = GameState & {
  [recordedUseObserver]?: (id: InstanceId, reference: Reference, state: GameState,
    path: Diagnostic['path']) => void;
  [operationBoundaryObserver]?: (state: GameState, path: Diagnostic['path']) => void;
};

/** 実行記録の個体への参照を取り出す。新しい結果の発行 ID は含めない。 */
export function readRecordedReferenceIds(value: unknown) {
  const ids = new Set<InstanceId>();
  JSON.stringify(value, (key, member: unknown) => {
    if (typeof member === 'string'
      && ['instanceId', 'material', 'observedInstanceId'].includes(key)) {
      ids.add(member as InstanceId);
    }
    if (Array.isArray(member)
      && ['cards', 'candidates', 'knownTop', 'knownBottom', 'unordered'].includes(key)) {
      for (const id of member) if (typeof id === 'string') ids.add(id as InstanceId);
    }
    return member;
  });
  return ids;
}

/** 先行する操作が済んだ盤面で、実際に使われた参照を読む。 */
export function observeRecordedReferences(state: ObservedReferenceState, operand: unknown,
  path: Diagnostic['path']) {
  const observe = state[recordedUseObserver];
  if (!observe) return;
  for (const id of readRecordedReferenceIds(operand)) {
    observe(id, resolveRecordedReference(state, id), state, path);
  }
}

/** 操作の境界を記録し、個々の結果や公開後に読む参照はその処理に任せる。 */
export function observeOperationReferences(state: ObservedReferenceState,
  operation: RecordedOperation, path: Diagnostic['path']) {
  state[operationBoundaryObserver]?.(state, path);
  if (operation.kind !== 'draw' && operation.kind !== 'banishTop' && operation.kind !== 'reveal') {
    observeRecordedReferences(state, operation, path);
  }
}
