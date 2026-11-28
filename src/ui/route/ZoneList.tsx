import { routeScreenMessages as messages } from './routeScreenMessages';
import type { ZoneRow, ZoneView } from './zoneRows';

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

/** 領域ごとに小見出しを付け、カードを 1 行ずつ並べる。空の領域は「なし」と出す。 */
export function ZoneList({ zones }: { zones: readonly ZoneView[] }) {
  return (
    <div className="ZoneList">
      {zones.map(({ zone, rows }) => (
        <div className="ZoneList-zone" key={zone}>
          <h4 className="ZoneList-heading">{messages.zones[zone]}</h4>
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
