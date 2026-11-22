import type { GameState, PlayerState } from './gameState';
import type { Decoder } from '../decoding/decoder';
import { decodeEffectReference } from '../catalog/decodeDefinitions';
import { decodeDeckRegistration } from '../deck/decodeDeck';
import {
  array, nullable, object, optional, readCount, readPositive, readString, uniqueArray,
} from '../decoding/decoder';
import {
  duration, instanceId, nodeId, occurrenceId, phase, player, strings,
} from '../decoding/vocabulary';
import { decodeChainState, decodeResponseWindow } from '../history/decodeChain';
import {
  decodeActiveRestriction, decodeDeckKnowledge, decodeUsageCommitment, decodeUsageSubject,
} from '../operations/decodeOperations';
import {
  cardFields, decodeFieldOccurrence, decodeLocatedCard, decodeLocation,
} from './decodeCards';

/** プレイヤーの残り回数と、各プレイヤーが知るデッキの順序を読む。 */
const decodePlayerState: Decoder<PlayerState> = object({
  registeredDeck: nullable(decodeDeckRegistration), lifePoints: readCount,
  normalSummonsRemaining: readCount, remainingDeckCount: nullable(readCount),
  deckKnowledgeByViewer: object({ self: decodeDeckKnowledge, opponent: decodeDeckKnowledge }),
});

const histories = {
  usages: array(object({ subject: decodeUsageSubject, turn: readPositive,
    reservations: array(decodeUsageCommitment), consumed: readCount })),
  declarations: array(object({ player, historyKey: readString, turn: readPositive,
    konamiId: readPositive })),
  restrictions: uniqueArray(decodeActiveRestriction, entry => entry.id, ['id']),
};
const stateCard = object({ ...cardFields, location: decodeLocation, knownTo: array(player) });
/** 再生を行わず盤面の各記録を読む。 */
const decodeGameState: Decoder<GameState> = object({
  turn: readPositive, turnPlayer: player, phase,
  players: object({ self: decodePlayerState, opponent: decodePlayerState }),
  cards: uniqueArray(stateCard, card => card.instanceId, ['instanceId']),
  retiredOccurrences: optional(uniqueArray(occurrenceId, id => id)),
  reserved: array(instanceId), chain: nullable(decodeChainState),
  window: nullable(decodeResponseWindow),
  pendingTriggers: array(object({ source: decodeLocatedCard, effect: decodeEffectReference })),
  ...histories, negatedEffects: array(object({ occurrence: decodeFieldOccurrence, duration })),
  assumptions: strings, manualNodeIds: array(nodeId),
});

export { decodeGameState, decodePlayerState, histories };
