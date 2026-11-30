import type {
  EffectReference, MoveCause, MoveReason, NegationPeriod, RestrictionDefinition,
  SummonSpecification,
} from '../catalog/definitions';
import type { InstanceId, LinkId, NodeId, Player } from '../identifiers';
import type { FieldOccurrence, FieldPlacement, LocatedCard, Location } from '../state/cards';

/** 残りの候補を失わず、プレイヤーが知っている順序だけを保存する。 */
export interface DeckKnowledge {
  knownTop: readonly InstanceId[];
  knownBottom: readonly InstanceId[];
  unordered: readonly InstanceId[];
}

/** どの枠を消費したかが不明なら候補集合ごと残す。 */
export type CardOutcome =
  | { kind: 'sampled' | 'specified'; instanceId: InstanceId }
  | { kind: 'unknown'; resultId: InstanceId; candidates: readonly InstanceId[]; owner?: Player };

/** 回数を共有する範囲と、その回数を使う側。 */
export type UsageSubject = { player: Player; policyKey: string } & (
  | { scope: 'player' }
  | { scope: 'group'; groupKey: string }
  | { scope: 'cardName'; konamiId: number }
  | { scope: 'instance'; instanceId: InstanceId }
  | { scope: 'occurrence'; occurrence: FieldOccurrence }
);

/** 回数を仮押さえした発動または召喚手順を参照する。 */
export type UsageCommitment = { linkId: LinkId } | { procedureNodeId: NodeId };

/** 効果の版と回数制限のキーを指定し、その使用回数を更新する。 */
export interface UsageTransition {
  kind: 'usage';
  subject: UsageSubject;
  effect: EffectReference;
  commitment: UsageCommitment;
  transition: 'reserve' | 'confirm' | 'consume' | 'release';
}

/** 制約の発生元と適用先を保存し、失効時に同じ制約を参照する。 */
export interface ActiveRestriction {
  id: string;
  definition: RestrictionDefinition;
  player: Player;
  source: LocatedCard;
  startsAt: NodeId;
}

/** 節の実行結果。抽選を含め、再生時にもう一度選ぶ値は持たない。 */
export type RecordedOperation =
  | ({ kind: 'move'; card: LocatedCard; cause: MoveCause } & (
      | { reason: MoveReason; to: Location; replacedBy?: never; placementEffect?: never }
      | { reason: 'place'; cause: 'effect'; to: FieldPlacement & { zone: 'extraMonster' };
          placementEffect: { effect: EffectReference; clauseKey: string; actor?: Player };
          replacedBy?: never }
      | { reason: 'discard'; to: Location & { zone: 'banished' }; placementEffect?: never;
          replacedBy: { cause: 'effect'; evidenceId: string; effect?: EffectReference } }
    ))
  | ({ kind: 'summon'; card: LocatedCard; to: FieldPlacement;
      materials: readonly { card: LocatedCard; to: Location }[] }
      & SummonSpecification<{ cause: 'effect'; effect: EffectReference; clauseKey: string }>)
  | { kind: 'attach'; card: LocatedCard; host: FieldOccurrence }
  | { kind: 'detach'; material: InstanceId; host: FieldOccurrence; to: Location }
  /** 未確定の抽選結果なら、card が結果の個体、observedInstanceId が判明した候補を指す。 */
  | { kind: 'reveal'; card: LocatedCard; toPlayer: Player; observedInstanceId?: InstanceId }
  | { kind: 'draw'; player: Player; results: readonly CardOutcome[] }
  | { kind: 'banishTop'; player: Player; face: 'up' | 'down'; results: readonly CardOutcome[] }
  | { kind: 'shuffle'; player: Player; outcome: 'unknown'; order?: DeckKnowledge }
  | { kind: 'shuffle'; player: Player; outcome: 'sampled' | 'specified';
      order: DeckKnowledge }
  | { kind: 'payLifePoints'; player: Player; amount: number }
  | { kind: 'declareName'; player: Player; historyKey: string; konamiId: number }
  | { kind: 'negateActivation' | 'negateEffect'; linkId: LinkId }
  | ({ kind: 'negateInstance'; occurrence: FieldOccurrence } & NegationPeriod)
  | { kind: 'applyRestriction'; restriction: ActiveRestriction }
  | { kind: 'expireRestriction'; restrictionId: string }
  | UsageTransition;

/** 操作に記録された移動元・公開元を個体ごとに取り出す。 */
export function getLocatedOperands(operation: RecordedOperation): LocatedCard[] {
  if (operation.kind === 'detach') {
    const { material, host } = operation;
    return [{ instanceId: material, location: { zone: 'material', host } }];
  }
  if (!('card' in operation)) return [];
  return operation.kind === 'summon'
    ? [operation.card, ...operation.materials.map(row => row.card)] : [operation.card];
}

/** デッキの元個体・枠を取り出す。公開の元個体は、その場で適用する仮定を探すときだけ含める。 */
export function getDeckOperands(operation: RecordedOperation, includeReveal = false) {
  if (operation.kind === 'reveal' && !includeReveal) return [];
  return getLocatedOperands(operation).flatMap(({ instanceId, location }) =>
    location.zone === 'deck' ? [{ instanceId, player: location.player }] : []);
}
