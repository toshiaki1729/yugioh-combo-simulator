import { projectBoard, type RouteSession } from '../../moves';
import { isUnknownOpponentCard } from './cardNames';
import { routeScreenMessages as messages } from './routeScreenMessages';
import { ZoneList } from './ZoneList';
import { listBoardZones } from './zoneRows';

/** 盤面の領域とデッキの内訳が受け取るもの。state は今の盤面か、下書きが動かした後の盤面。 */
export interface BoardZonesProps {
  board: Pick<RouteSession, 'state' | 'catalog' | 'getCard'>;
  level?: 4 | 5;
}

/** 領域の一覧と、デッキの残りの内訳。 */
export function BoardZones({ board, level = 4 }: BoardZonesProps) {
  const { zones, decks } = projectBoard(board);
  const Heading = level === 5 ? 'h5' : 'h4';
  const unknown = new Set(board.state.cards.filter(isUnknownOpponentCard)
    .map(card => card.instanceId));
  const views = listBoardZones(zones, unknown);
  // 自分のデッキの内訳は自分の領域の後ろに置き、相手の領域はその後に続ける。
  const opponent = views.filter(view => view.side === 'opponent');
  return (
    <>
      <ZoneList zones={views.filter(view => view.side === 'self')} level={level} />
      <div className="ZoneList-zone">
        <Heading className="ZoneList-heading">{messages.zones.deck}</Heading>
        <p className="tabular-nums">{messages.deckCount(decks.self)}</p>
      </div>
      {opponent.length > 0 && <ZoneList zones={opponent} level={level} />}
    </>
  );
}

/**
 * 今の盤面を、領域の一覧とデッキの残りの内訳で表示する。手動処理で記録した手を経た盤面には、
 * 手順の一覧と着地点と同じ「手動処理を含む」を見出しの下に添える。
 */
export function RouteBoard({ session }: { session: RouteSession }) {
  const isManual = session.nodes.some(node => node.executable.processing.mode === 'manual');
  return (
    <div className="RouteBoard">
      <h3 className="RouteSection-subheading">{messages.boardHeading}</h3>
      {isManual && <p className="MoveNodes-labels">{messages.manualLanding}</p>}
      <BoardZones board={session} />
    </div>
  );
}
