import { routeScreenMessages as messages } from './routeScreenMessages';
import type { ZoneRow, ZoneView } from './zoneRows';

function describeZone(zone: ZoneView['zone'], side: ZoneView['side']) {
  const name = messages.zones[zone];
  return side === 'opponent' ? messages.opponentZone(name) : name;
}

function ZoneRowItem({ row, isMaterial }: { row: ZoneRow; isMaterial: boolean }) {
  const notes = isMaterial ? [messages.material, ...row.notes] : row.notes;
  return (
    <li className={isMaterial ? 'ZoneList-row ZoneList-material' : 'ZoneList-row'}>
      <span className="ZoneList-name">{row.name}</span>
      {notes.length > 0 && <span className="ZoneList-note">{notes.join('・')}</span>}
      {row.materials.length > 0 && (
        <ul className="ZoneList-materials">
          {row.materials.map(material => (
            <ZoneRowItem key={material.key} row={material} isMaterial />
          ))}
        </ul>
      )}
    </li>
  );
}

/** 領域の一覧が受け取るもの。level は領域の見出しの段（入力欄の中の盤面では 1 段下げる）。 */
export interface ZoneListProps {
  zones: readonly ZoneView[];
  level?: 4 | 5;
}

/** 領域ごとに小見出しを付け、カードを 1 行ずつ並べる。空の領域は「なし」と出す。相手の領域は「相手の」を付ける。 */
export function ZoneList({ zones, level = 4 }: ZoneListProps) {
  const Heading = level === 5 ? 'h5' : 'h4';
  return (
    <div className="ZoneList">
      {zones.map(({ zone, side, rows }) => (
        <div className="ZoneList-zone" key={`${side}:${zone}`}>
          <Heading className="ZoneList-heading">{describeZone(zone, side)}</Heading>
          {rows.length > 0 ? (
            <ul className="ZoneList-rows">
              {rows.map(row => <ZoneRowItem key={row.key} row={row} isMaterial={false} />)}
            </ul>
          ) : <p className="ZoneList-empty">{messages.empty}</p>}
        </div>
      ))}
    </div>
  );
}
