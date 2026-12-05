import type { NegationPeriod, Phase } from '../catalog/definitions';
import type { RulesContext } from '../catalog/evidence';
import type { DeckRegistration } from '../deck/deck';
import type { ChainState, OrderedTrigger, ResponseWindow } from '../history/chain';
import type { ChainId, InstanceId, LinkId, NodeId, OccurrenceId, Player, WindowId }
  from '../identifiers';
import type {
  ActiveRestriction, DeckKnowledge, UsageCommitment, UsageSubject, UsageTransition,
} from '../operations/operations';
import type { CardInstance, FieldOccurrence, Location } from './cards';

/** 手番の残りと、実数・各プレイヤーの知識を別々に残す。 */
export interface PlayerState {
  registeredDeck: DeckRegistration | null;
  lifePoints: number;
  normalSummonsRemaining: number;
  remainingDeckCount: number | null;
  deckKnowledgeByViewer: Record<Player, DeckKnowledge>;
  /** 再生用の順序は、プレイヤーに公開した順序と別に保存する。 */
  recordedDeckOrder?: DeckKnowledge;
}

/** ある視点で同時に成り立つ個体の割り当てと、盤面の枠番号で表した順序。 */
export interface IdentityLayout {
  domains: readonly (readonly InstanceId[])[];
  bindings: readonly (readonly InstanceId[])[];
  orders: Record<Player, { knownTop: readonly number[]; unordered: readonly number[];
    knownBottom: readonly number[] }>;
}

/** 盤面は両者の個体につき現在地を一つだけ持つ。履歴から導く値。 */
export interface GameState {
  rulesContext?: RulesContext;
  turn: number;
  turnPlayer: Player;
  phase: Phase;
  players: Record<Player, PlayerState>;
  layouts?: Record<Player | 'actual', readonly IdentityLayout[]>;
  /** 上限に達した視点では、各枠の候補は安全側の範囲。実際の履歴だけは検証用に一案残す。 */
  limitedViews?: readonly (Player | 'actual')[];
  /** 縮約した視点で、判定に必要な候補の組を保持する。 */
  ruleLayouts?: Partial<Record<Player, readonly IdentityLayout[]>>;
  /** 割り当てを縮約しても、結果 ID が指す個体の持ち主は変わらない。 */
  resultOwners?: readonly { resultId: InstanceId; owner: Player }[];
  cards: readonly (Omit<CardInstance, 'owner'> & { owner: Player | null;
    location: Location; knownTo: readonly Player[];
    setTurn?: number; canActivateOnSetTurn?: boolean;
    possibleInstances?: Record<Player | 'actual', readonly InstanceId[]> })[];
  /** 結果の識別子を元の個体に対応づけるため、抽選前の属性を残す。 */
  identitySources?: readonly CardInstance[];
  /** 場を離れた個体の古い参照が、再登場した個体を指さないようにする。 */
  retiredOccurrences?: readonly OccurrenceId[];
  /** 手順の処理中だけ保持する選択。手順を確定した盤面には残さない。 */
  boundChoiceInstances?: readonly InstanceId[];
  reserved: readonly InstanceId[];
  chain: ChainState | null;
  window: ResponseWindow | null;
  pendingTriggers: readonly OrderedTrigger[];
  /** 開いた機会の識別子、発動・終了したチェーンの識別子、各手順の回数の変更。 */
  history?: readonly { nodeId: NodeId; windowId?: WindowId; chainId?: ChainId; linkId?: LinkId;
    usageTransitions: readonly UsageTransition[] }[];
  usages: readonly { subject: UsageSubject; turn: number;
    reservations: readonly UsageCommitment[]; consumed: number }[];
  declarations: readonly { player: Player; historyKey: string; turn: number; konamiId: number }[];
  restrictions: readonly ActiveRestriction[];
  negatedEffects: readonly (NegationPeriod & { occurrence: FieldOccurrence; turn?: number })[];
  /** 場を離れても無効が続くと定義された、解決待ちの効果の発動元。 */
  departedNegatedOccurrences?: readonly OccurrenceId[];
  assumptions: readonly string[];
  manualNodeIds: readonly NodeId[];
  /** 解決した効果の詳細が不明なら、発動元が場を離れても外部の許可を排除できない。 */
  unverifiedResolution?: NodeId;
}
