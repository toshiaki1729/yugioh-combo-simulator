import type { EffectReference, Phase, Duration } from '../catalog/definitions';
import type { DeckRegistration } from '../deck/deck';
import type { ChainState, ResponseWindow } from '../history/chain';
import type { InstanceId, NodeId, OccurrenceId, Player } from '../identifiers';
import type {
  ActiveRestriction, DeckKnowledge, UsageCommitment, UsageSubject,
} from '../operations/operations';
import type { CardInstance, FieldOccurrence, LocatedCard, Location } from './cards';

/** 手番の残りと、実数・各プレイヤーの知識を別々に残す。 */
export interface PlayerState {
  registeredDeck: DeckRegistration | null;
  lifePoints: number;
  normalSummonsRemaining: number;
  remainingDeckCount: number | null;
  deckKnowledgeByViewer: Record<Player, DeckKnowledge>;
}

/** 盤面は両者の個体につき現在地を一つだけ持つ。履歴から導く値。 */
export interface GameState {
  turn: number;
  turnPlayer: Player;
  phase: Phase;
  players: Record<Player, PlayerState>;
  cards: readonly (CardInstance & { location: Location; knownTo: readonly Player[] })[];
  /** 場を離れた個体の古い参照が、再登場した個体を指さないようにする。 */
  retiredOccurrences?: readonly OccurrenceId[];
  reserved: readonly InstanceId[];
  chain: ChainState | null;
  window: ResponseWindow | null;
  pendingTriggers: readonly { source: LocatedCard; effect: EffectReference }[];
  usages: readonly { subject: UsageSubject; turn: number;
    reservations: readonly UsageCommitment[]; consumed: number }[];
  declarations: readonly { player: Player; historyKey: string; turn: number; konamiId: number }[];
  restrictions: readonly ActiveRestriction[];
  negatedEffects: readonly { occurrence: FieldOccurrence; duration: Duration }[];
  assumptions: readonly string[];
  manualNodeIds: readonly NodeId[];
}
