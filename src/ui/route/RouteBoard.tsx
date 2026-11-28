import { projectBoard, type RouteSession } from '../../moves';
import { routeScreenMessages as messages } from './routeScreenMessages';
import { ZoneList } from './ZoneList';
import { listBoardZones } from './zoneRows';

/** 今の盤面を、領域の一覧とデッキの残りの内訳で表示する。 */
export function RouteBoard({ session }: { session: RouteSession }) {
  const { zones, decks } = projectBoard(session);
  return (
    <div className="RouteBoard">
      <h3 className="RouteSection-subheading">{messages.boardHeading}</h3>
      <ZoneList zones={listBoardZones(zones)} />
      <div className="ZoneList-zone">
        <h4 className="ZoneList-heading">{messages.zones.deck}</h4>
        <p className="tabular-nums">{messages.deckCount(decks.self)}</p>
      </div>
    </div>
  );
}
