import type { Condition } from '../catalog/definitions';
import type { RulesContext } from '../catalog/evidence';
import type { HandUse } from '../deck/deck';
import type { BranchId, InstanceId, NodeId, Player, WindowId } from '../identifiers';
import type { GameState } from '../state/gameState';
import type { CardAttributes, CardInstance, Location } from '../state/cards';

/** 視点を記録していない旧形式の着地点は自分側から読む。 */
export const DEFAULT_LANDING_VIEWER = 'self';

/** この手から先の経路だけに導入するカードと仮定。 */
export type BranchPremise = {
  /** この手の行為者を基準に、応答に必要と仮定した条件を残す。 */
  requiredConditions?: readonly Condition[];
  assumptions: readonly string[];
  evidenceIds: readonly string[];
} & (
  | { kind: 'introduce'; cards: readonly (CardInstance & { location: Location })[] }
  | { kind: 'assumeAttributes'; instanceId: InstanceId; attributes: CardAttributes }
  | { kind: 'assumeDeckIdentity'; instanceId: InstanceId; konamiId: number; cardName: string;
      selection?: { clauseKey: string; choiceKey?: string } }
);

type HandLocation = Extract<Location, { zone: 'hand' }>;

/** 手札の使用可否は表示名と独立して保存する。 */
export type LandingCard = Pick<CardInstance, 'instanceId' | 'identity'>
  & { owner: GameState['cards'][number]['owner']; displayName: string;
      /** 結果の枠と、その視点で候補に残る元の個体を区別する。 */
      candidateInstances?: readonly InstanceId[] } & (
  | { location: HandLocation; use: HandUse }
  | { location: Exclude<Location, HandLocation>; use?: never }
);

/** 当時の表示名を含めて、現在のカード定義がなくても着地点を読めるようにする。 */
export interface Landing {
  viewer?: Player;
  /** 自分の裏側のエクストラデッキの枚数。旧版の記録では不明。 */
  faceDownExtraCount?: number;
  /** 初手の後で相手が引いた枚数。集計前の着地点には存在しない。 */
  opponentDrawCount?: number;
  cards: readonly LandingCard[];
  usages: GameState['usages'];
  declarations: GameState['declarations'];
  restrictions: GameState['restrictions'];
  negatedEffects?: GameState['negatedEffects'];
  manualNodeIds: readonly NodeId[];
  interruptionDetails: readonly string[];
  unresolved: readonly string[];
  stopReason?: string;
  goal?: Branch['goal'];
  criticalWindows?: readonly WindowId[];
  baseline?: BaselineReference;
  parent?: BaselineReference;
}

/** 比較元のルートは、同じ識別子の改訂後にも当時の先端を指す。 */
export type BaselineReference = Pick<Branch, 'id' | 'revision' | 'tip'>;

/** 選択を変えた手順を後の分岐でも元の選択と照合するための参照。 */
export interface ChoiceOrigin {
  nodeId: NodeId;
  choiceKey: string;
  clauseKey?: string;
}

/** 節点の親子関係と、比較のために選んだ分岐点を分ける。 */
export type ForkPoint =
  | { kind: 'window'; nodeId: NodeId; windowId: WindowId }
  /** 分岐先の一手と、分岐元で別の操作または誘発順を選んだ一手。 */
  | { kind: 'decision'; nodeId: NodeId; originNodeId: NodeId; decision: 'action' | 'triggerOrder' }
  | (ChoiceOrigin & { kind: 'choice';
      /** nodeId は元の選択を指し、別の選択を確定した一手をこちらに残す。 */
      alternativeNodeId?: NodeId });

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
  /** 訂正前の同じ枝の版。旧版の先端も引き続き開ける。 */
  previousRevision?: string;
  /** 再確認を保留した版にも着地点の視点を引き継ぐ。 */
  landingViewer?: Player;
  /** 同じ先端の盤面を共有しても、分岐元は枝の版ごとに異なる。 */
  landingParent?: BaselineReference;
  openingId: string;
  context: RulesContext;
  tip: NodeId;
  fork: ForkPoint | null;
  goal?: { description: string; deadline?: string; result: 'reached' | 'unreached' | 'unassessed' };
  criticalWindows: readonly WindowId[];
  memo: readonly MemoReference[];
  notes?: Pick<Landing, 'interruptionDetails' | 'unresolved' | 'stopReason'>;
}
