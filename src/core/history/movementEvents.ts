import type { MoveReason, SummonMethod, TreatedAsSummon } from '../catalog/definitions';
import type { ChainId, InstanceId, NodeId, Player, WindowId } from '../identifiers';
import type { RecordedOperation } from '../operations/operations';
import type { SummonAuthority } from '../operations/summonPolicy';
import type { LocatedCard, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { matchesLocation } from '../state/locations';
import { isEvaluatorAtLeast, type ExecutableNode, type LifecyclePoint } from './history';

type MoveMethod = MoveReason | 'draw' | 'banishTop';

/** 場の登場は移動前後の所在に残し、同時に行われた処理と誘発の機会を区別する。 */
export type MovementEvent = {
  nodeId: NodeId;
  actor: Player;
  instanceId: InstanceId;
  from: Location;
  to: Location;
  group: string;
  chainId?: ChainId;
  windowId?: WindowId;
} & (
  | { kind: 'summon'; method: SummonMethod; treatedAs?: TreatedAsSummon }
  | { kind: 'move'; method: MoveMethod }
);

/** 同じ手で再度移動する前に、成功した操作の実際の移動先を下書きに記録する。 */
export function recordMovementEvents(state: GameState, origins: GameState['cards'],
  node: ExecutableNode, eventGroup: number, operation: RecordedOperation,
  action?: SummonAuthority['summonAction']) {
  if (!isEvaluatorAtLeast(node.versions.evaluator, '7')) return;
  const { lifecycle, actor, id: nodeId } = node;
  if (lifecycle.kind === 'pass' || lifecycle.kind === 'endTurn') return;
  const isProcedure = lifecycle.kind === 'procedure';
  const owner = isProcedure ? { windowId: lifecycle.opens.id }
    : { chainId: lifecycle.kind === 'activate' ? lifecycle.link.chainId : lifecycle.chainId };
  // 素材の移動とリリースは、召喚の成功より前に行う。
  const group = `${state.history?.length ?? 0}:${eventGroup}`;
  const events: MovementEvent[] = [];
  function move({ instanceId, location: from }: LocatedCard, method: MoveMethod,
    groupId = group, destination?: Location) {
    // デッキへ戻ると結果 ID が失効する。墓地に残す融合素材には移動がない。
    const to = state.cards.find(card => card.instanceId === instanceId)?.location ?? destination;
    if (!to || matchesLocation(from, to)) return;
    events.push({ ...owner, actor, nodeId, group: groupId, instanceId, from, to, kind: 'move',
      method });
  }
  switch (operation.kind) {
    case 'move': move(operation.card, operation.reason, group, operation.to); break;
    case 'summon': {
      const { method, treatedAs, card, materials, to } = operation;
      const isRelease = method === 'normal' || action?.materials?.releaseAsFusionMaterial;
      const materialGroup = group + ':materials';
      for (const material of materials) {
        move(material.card, isRelease ? 'release' : 'material', materialGroup, material.to);
      }
      events.push({ ...owner, actor, nodeId, group, instanceId: card.instanceId,
        from: card.location, to, kind: 'summon', method, ...(treatedAs && { treatedAs }) });
      break;
    }
    case 'attach': move(operation.card, 'material'); break;
    case 'detach': {
      // 素材と重ね先の両方に別名を使えるので、実際に離れた素材の参照を残す。
      const material = origins.find((card, i) => card.location.zone === 'material'
        && !matchesLocation(card.location, state.cards[i].location));
      if (material) move(material, 'material', group, operation.to);
      break;
    }
    case 'draw': case 'banishTop':
      for (const result of operation.results) {
        const instanceId = result.kind === 'unknown' ? result.resultId : result.instanceId;
        move({ instanceId, location: { zone: 'deck', player: operation.player } }, operation.kind);
      }
      break;
    default: return;
  }
  const key = isProcedure ? 'windowEvents' : 'chainEvents';
  const previous = state[key] ?? [];
  // 同じ個体が再び移動したら、直前の移動とは同時にならない。
  if (events.some(event => previous.some(row =>
    row.group === event.group && row.instanceId === event.instanceId))) {
    for (const event of events) event.group += ':' + previous.length;
  }
  state[key] = [...previous, ...events];
}

/** 応答で始めたチェーンでは前の機会を引き継ぎ、両者のパスで閉じる。 */
export function finishMovementEvents(state: GameState, point: LifecyclePoint) {
  if (point.kind === 'pass' || point.kind === 'endTurn') delete state.windowEvents;
  if (point.kind === 'procedure') state.windowEvents ??= [];
  if (point.kind !== 'closeChain') return;
  state.windowEvents = (state.chainEvents ?? []).map(event => ({
    ...event, windowId: point.opens.id,
  }));
  delete state.chainEvents;
}
