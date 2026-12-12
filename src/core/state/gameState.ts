import type { NegationPeriod, Phase } from '../catalog/definitions';
import type { RulesContext } from '../catalog/evidence';
import type { DeckRegistration } from '../deck/deck';
import type { ChainState, OrderedTrigger, ResponseWindow } from '../history/chain';
import type { CheckedState } from '../judgment/judgment';
import type { MovementEvent } from '../history/movementEvents';
import type { ChainId, InstanceId, LinkId, NodeId, OccurrenceId, Player, WindowId }
  from '../identifiers';
import type {
  ActiveRestriction, DeckKnowledge, UsageCommitment, UsageSubject, UsageTransition,
} from '../operations/operations';
import type { CardInstance, FieldOccurrence, LocatedCard, Location } from './cards';

/** 訂正の試算で、同じ文字列を使い直した枠と以前の枠を区別する。 */
export const issuedDeckSlots = Symbol('issued-deck-slots');

/** 一手の試算中だけ、各操作が照合した継続状態を集める。 */
export const stateChecks = Symbol('state-checks');

/** 手番の残りと、実数・各プレイヤーの知識を別々に残す。 */
export interface PlayerState {
  registeredDeck: DeckRegistration | null;
  /** 登録枠から再現できない識別子を使う初手では、その初手の個体を保持する。 */
  extraDeckOriginals?: readonly InstanceId[];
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

/** 結果に許される元個体。参照の所在や並び順とは別に扱う。 */
export interface DeckResultOrigins {
  resultId: InstanceId;
  originals: readonly InstanceId[];
}

/** 盤面は両者の個体につき現在地を一つだけ持つ。履歴から導く値。 */
export interface GameState {
  [stateChecks]?: Map<string, CheckedState>;
  [issuedDeckSlots]?: ReadonlySet<InstanceId>;
  rulesContext?: RulesContext;
  /** 枠ごとの候補を保持する evaluator 7 の盤面。 */
  recordedState?: boolean;
  /** 抽選の記録を、画面でたどれる操作とその中の枚数に対応付ける。 */
  recordedDeckActions?: readonly { kind: 'draw' | 'banishTop'; player: Player; nodeId?: NodeId;
    results: readonly (InstanceId | null)[] }[];
  /** デッキへ戻したため参照できなくなった結果 ID。 */
  retiredDeckResults?: readonly InstanceId[];
  /** 参照を外す時点の候補。現在の所在ではなく、判定や訂正を確かめる資料。 */
  retiredResultOrigins?: readonly DeckResultOrigins[];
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
    recordedAliases?: readonly InstanceId[];
    /** 抽選やデッキに戻す処理で生じた枠を、訂正時に照合する。 */
    recordedSlotOrigin?: { resultId: InstanceId; candidates: readonly InstanceId[];
      returned?: boolean };
    countsOnly?: boolean;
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
  /** 今の応答先の出来事と、解決を終えるまで次の応答に使えない出来事。 */
  windowEvents?: readonly MovementEvent[];
  chainEvents?: readonly MovementEvent[];
  pendingTriggers: readonly OrderedTrigger[];
  /** 開いた機会の識別子、発動・終了したチェーンの識別子、各手順の回数の変更。 */
  history?: readonly { nodeId: NodeId; windowId?: WindowId; chainId?: ChainId; linkId?: LinkId;
    recordsDeckActions?: boolean;
    usageTransitions: readonly UsageTransition[] }[];
  usages: readonly { subject: UsageSubject; turn: number;
    reservations: readonly UsageCommitment[]; consumed: number }[];
  declarations: readonly { player: Player; historyKey: string; turn: number; konamiId: number }[];
  restrictions: readonly ActiveRestriction[];
  /** 場を離れる場合に除外される登場。 */
  banishOnDeparture?: readonly FieldOccurrence[];
  negatedEffects: readonly (NegationPeriod & { occurrence: FieldOccurrence; turn?: number;
    source?: LocatedCard; startsAt?: NodeId })[];
  /** 場を離れても無効が続くと定義された、解決待ちの効果の発動元。 */
  departedNegatedOccurrences?: readonly (OccurrenceId | {
    occurrenceId: OccurrenceId; startsAt: NodeId;
  })[];
  assumptions: readonly string[];
  manualNodeIds: readonly NodeId[];
  /** 解決した効果の詳細が不明なら、発動元が場を離れても外部の許可を排除できない。 */
  unverifiedResolution?: NodeId;
}
