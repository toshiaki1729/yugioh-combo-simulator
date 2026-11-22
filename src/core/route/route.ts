import type { Condition } from '../catalog/definitions';
import type { RulesContext } from '../catalog/evidence';
import type { HandUse } from '../deck/deck';
import type { BranchId, InstanceId, NodeId, WindowId } from '../identifiers';
import type { GameState } from '../state/gameState';
import type { CardAttributes, CardInstance, Location } from '../state/cards';

/** この手から先の経路だけに導入するカードと仮定。 */
export type BranchPremise = {
  /** この手の行為者を基準に、応答に必要と仮定した条件を残す。 */
  requiredConditions?: readonly Condition[];
  assumptions: readonly string[];
  evidenceIds: readonly string[];
} & (
  | { kind: 'introduce'; cards: readonly (CardInstance & { location: Location })[] }
  | { kind: 'assumeAttributes'; instanceId: InstanceId; attributes: CardAttributes }
);

type HandLocation = Extract<Location, { zone: 'hand' }>;

/** 手札の使用可否は表示名と独立して保存する。 */
export type LandingCard = Pick<CardInstance, 'instanceId' | 'identity'>
  & { owner: GameState['cards'][number]['owner']; displayName: string } & (
  | { location: HandLocation; use: HandUse }
  | { location: Exclude<Location, HandLocation>; use?: never }
);

/** 当時の表示名を含めて、現在のカード定義がなくても着地点を読めるようにする。 */
export interface Landing {
  cards: readonly LandingCard[];
  usages: GameState['usages'];
  declarations: GameState['declarations'];
  restrictions: GameState['restrictions'];
  manualNodeIds: readonly NodeId[];
  interruptionDetails: readonly string[];
  unresolved: readonly string[];
  stopReason?: string;
}

/** 節点の親子関係と、比較のために選んだ分岐点を分ける。 */
export type ForkPoint = { nodeId: NodeId } & (
  | { kind: 'window'; windowId: WindowId }
  | { kind: 'choice'; choiceKey: string }
);

/** メモの番号は実行する節点の識別子とは独立している。 */
export interface MemoReference {
  document: string;
  entry: string;
  status: 'recorded' | 'unexplored';
}

/** 比較元を版ごとに固定できるよう、枝自身も版と先端を持つ。 */
export interface Branch {
  id: BranchId;
  revision: string;
  openingId: string;
  context: RulesContext;
  tip: NodeId;
  fork: ForkPoint | null;
  goal?: { description: string; deadline?: string; result: 'reached' | 'unreached' | 'unassessed' };
  criticalWindows: readonly WindowId[];
  memo: readonly MemoReference[];
}
