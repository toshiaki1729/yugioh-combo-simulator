import type { DeckVersion, Opening } from '../deck/deck';
import { createOpening } from '../deck/createOpening';
import { isRegisteredExtraDeckOriginal } from '../deck/deckInstances';
import type { OpeningRequest, OpeningResult } from '../deck/openingRequest';
import type { Player } from '../identifiers';
import type { DeckKnowledge } from '../operations/operations';
import type { CardInstance, Location } from './cards';
import type { GameState, PlayerState } from './gameState';

/** 開始時のライフポイント（MD・OCG 共通）。 */
export const STARTING_LIFE_POINTS = 8000;
/** ターンプレイヤーが 1 ターンに行える通常召喚の回数。 */
export const NORMAL_SUMMONS_PER_TURN = 1;
/** 記録を始めるターン。先攻の 1 ターン目。 */
export const FIRST_TURN = 1;

type StateCard = GameState['cards'][number];

function placeCard(card: CardInstance, location: Location, knownTo: readonly Player[]): StateCard {
  return { ...card, location, knownTo };
}

// デッキの順序は、場面で指定するまで分からないものとして扱う。
function createUnorderedKnowledge(cards: readonly CardInstance[]): DeckKnowledge {
  return { knownTop: [], knownBottom: [], unordered: cards.map(card => card.instanceId) };
}

function createSelfState(opening: Opening): PlayerState {
  const knowledge = createUnorderedKnowledge(opening.remaining.main);
  const extra = opening.remaining.extra.map(card => card.instanceId);
  const hasCustomIds = extra.some(id => !isRegisteredExtraDeckOriginal(opening.registeredDeck, id));
  return {
    registeredDeck: opening.registeredDeck, lifePoints: STARTING_LIFE_POINTS,
    ...(hasCustomIds && { extraDeckOriginals: extra }),
    normalSummonsRemaining: NORMAL_SUMMONS_PER_TURN,
    remainingDeckCount: opening.remaining.main.length,
    deckKnowledgeByViewer: { self: knowledge, opponent: knowledge },
  };
}

// 相手のデッキは登録しないため、枚数も順序も不明のままにする。
function createOpponentState(): PlayerState {
  const knowledge = createUnorderedKnowledge([]);
  return {
    registeredDeck: null, lifePoints: STARTING_LIFE_POINTS, normalSummonsRemaining: 0,
    remainingDeckCount: null, deckKnowledgeByViewer: { self: knowledge, opponent: knowledge },
  };
}

function placeOpeningCards(opening: Opening): StateCard[] {
  const { remaining } = opening;
  return [
    ...opening.hand.map(({ card }) =>
      placeCard(card, { zone: 'hand', player: card.owner }, [card.owner])),
    ...remaining.main.map(card => placeCard(card, { zone: 'deck', player: card.owner }, [])),
    ...remaining.extra.map(card =>
      placeCard(card, { zone: 'extra', player: card.owner, face: 'down' }, [card.owner])),
    ...remaining.side.map(card =>
      placeCard(card, { zone: 'side', player: card.owner }, [card.owner])),
  ];
}

/** 保存した初手だけから、先攻 1 ターン目のメインフェイズ 1 の盤面を作る。乱数は使わない。 */
export function createInitialState(opening: Opening): GameState {
  const cards = placeOpeningCards(opening);
  const hidden = cards.filter(card => ['deck', 'hand'].includes(card.location.zone));
  const main = hidden.map(card => card.instanceId);
  return {
    turn: FIRST_TURN, turnPlayer: 'self', phase: 'main1',
    ...(opening.rulesContext && { rulesContext: opening.rulesContext }),
    players: { self: createSelfState(opening), opponent: createOpponentState() },
    cards: cards.map(card => hidden.includes(card) ? { ...card, possibleInstances: {
      actual: [card.instanceId], self: [card.instanceId], opponent: main,
    } } : card),
    reserved: opening.hand.filter(entry => entry.use === 'reserved')
      .map(entry => entry.card.instanceId),
    chain: null, window: null, pendingTriggers: [], usages: [], declarations: [],
    restrictions: [], negatedEffects: [], assumptions: [], manualNodeIds: [],
  };
}

/** 構築の版と初手の作り方から、保存用の初手の記録と最初の盤面を作る。 */
export function startOpening(
  deck: DeckVersion, request: OpeningRequest,
): OpeningResult<{ opening: Opening; state: GameState }> {
  const opening = createOpening(deck, request);
  if (!opening.ok) return opening;
  return { ok: true, value: { opening: opening.value, state: createInitialState(opening.value) } };
}
