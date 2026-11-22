import type { Catalog } from '../catalog/definitions';
import type { NodeId } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import type { GameState } from '../state/gameState';
import { matchesLocation, matchesOccurrence } from '../state/locations';
import { applySummon } from './applySummon';
import { failOperation, type OperationFailure } from './operationMessages';
import type { RecordedOperation } from './operations';
import { checkMaterialHost, hasMaterialHost, relocateCard } from './relocateCard';

type Operation<K extends RecordedOperation['kind']> = Extract<RecordedOperation, { kind: K }>;

/** 節の位置を渡すと、その節の操作番号まで診断に残す。 */
export interface OperationContext {
  catalog: Catalog;
  nodeId: NodeId;
  path?: Diagnostic['path'];
}

/** 成功した操作列の盤面か、最初に失敗した操作の診断。 */
export type OperationResult = { ok: true; value: GameState } | OperationFailure;

function applyMove(state: GameState, operation: Operation<'move'>, catalog: Catalog) {
  return relocateCard(state, operation.card, operation.to, operation.reason, catalog, operation);
}

function applyAttach(state: GameState, operation: Operation<'attach'>, catalog: Catalog) {
  return relocateCard(state, operation.card, { zone: 'material', host: operation.host },
    'material', catalog);
}

function applyDetach(state: GameState, operation: Operation<'detach'>, catalog: Catalog) {
  const { host, material, to } = operation;
  const location = state.cards.find(entry => entry.instanceId === material)?.location;
  if (location?.zone !== 'material' || !matchesOccurrence(location.host, host)) {
    return failOperation('material-not-attached', material, ['host']);
  }
  const failure = checkMaterialHost(state, material, host, catalog);
  if (failure) return failure;
  return relocateCard(state, { instanceId: material, location }, to, 'material', catalog);
}

function applyReveal(state: GameState, operation: Operation<'reveal'>) {
  const { card, toPlayer } = operation;
  const source = state.cards.find(entry => entry.instanceId === card.instanceId);
  if (!source || !matchesLocation(source.location, card.location)) {
    return failOperation('instance-not-in-origin', card.instanceId, ['card', 'location']);
  }
  if (operation.observedInstanceId !== undefined || source.identity.kind === 'unresolved') {
    return failOperation('operation-unsupported', 'reveal.observedInstanceId');
  }
  if (!source.knownTo.includes(toPlayer)) {
    const revealed = { ...source, knownTo: [...source.knownTo, toPlayer] };
    state.cards = state.cards.map(entry => entry === source ? revealed : entry);
  }
}

function applyPayment(state: GameState, operation: Operation<'payLifePoints'>) {
  const { player, amount } = operation;
  const payer = state.players[player];
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > payer.lifePoints) {
    const detail = `${amount} / ${payer.lifePoints}`;
    return failOperation('life-point-payment-invalid', detail, ['amount']);
  }
  state.players[player] = { ...payer, lifePoints: payer.lifePoints - amount };
}

function applyOperation(state: GameState, operation: RecordedOperation, catalog: Catalog) {
  switch (operation.kind) {
    case 'move': return applyMove(state, operation, catalog);
    case 'summon': return applySummon(state, operation, catalog);
    case 'attach': return applyAttach(state, operation, catalog);
    case 'detach': return applyDetach(state, operation, catalog);
    case 'reveal': return applyReveal(state, operation);
    case 'payLifePoints': return applyPayment(state, operation);
    default: return failOperation('operation-unsupported', operation.kind);
  }
}

/** 手順内の全操作を適用できた場合だけ、新しい盤面を返す。 */
export function applyOperations(
  state: GameState, operations: readonly RecordedOperation[], context: OperationContext,
): OperationResult {
  const draft = { ...state, players: { ...state.players } };
  const operationPath = context.path ?? ['operations'];
  for (const [index, operation] of operations.entries()) {
    const hasEnded = draft.players.self.lifePoints === 0 || draft.players.opponent.lifePoints === 0;
    const failure = hasEnded ? failOperation('duel-ended', operation.kind)
      : applyOperation(draft, operation, context.catalog);
    if (failure) {
      const diagnostic = failure.diagnostic;
      const path = [...operationPath, index, ...diagnostic.path];
      return { ...failure, diagnostic: { ...diagnostic, nodeId: context.nodeId, path } };
    }
  }
  // 重ね先が場を離れた後で、その素材を墓地に送る操作を記録できる。
  const orphan = draft.cards.find(card => card.location.zone === 'material'
    && !hasMaterialHost(draft, card.location.host));
  if (orphan) {
    const failure = failOperation('material-host-left', orphan.instanceId, operationPath);
    return { ...failure, diagnostic: { ...failure.diagnostic, nodeId: context.nodeId } };
  }
  return { ok: true, value: draft };
}
