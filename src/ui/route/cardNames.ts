import type { CardIdentity, GameState } from '../../core';
import { getBoardCardName, type RouteSession } from '../../moves';
import { editScreenMessages } from './editScreenMessages';

type CardNames = Pick<RouteSession, 'catalog' | 'getCard'>;

/** 名前を付けるのに使う、カードの持ち主と正体。 */
export interface NamedCard {
  owner: GameState['cards'][number]['owner'];
  identity: CardIdentity;
}

/**
 * 相手のデッキは登録しないため、相手の名前の分からないカード（相手が引いたカード）は、自分のデッキの
 * 「その他」の枠とは呼ばずに「不明なカード」とする。
 */
export function isUnknownOpponentCard({ owner, identity }: NamedCard) {
  return owner === 'opponent' && identity.kind === 'anonymous';
}

/** 盤面・候補・手順の一覧で、カードを呼ぶ名前。 */
export function nameRouteCard(names: CardNames, card: NamedCard) {
  if (isUnknownOpponentCard(card)) return editScreenMessages.unknownCard;
  return getBoardCardName(names, card.identity);
}
