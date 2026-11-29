import type { Landing, LandingCard, Location } from '../../core';
import { getBoardCardName, type BoardCard, type RouteSession } from '../../moves';
import { routeScreenMessages as messages, type BoardZone } from './routeScreenMessages';

/** 領域の中の 1 行。素材は重ね先の行の下に入れる。 */
export interface ZoneRow {
  key: string;
  name: string;
  notes: readonly string[];
  materials: readonly ZoneRow[];
}

/** 見出しを付けて並べる 1 つの領域。 */
export interface ZoneView {
  zone: BoardZone;
  rows: readonly ZoneRow[];
}

/** 盤面と着地点で、領域を並べる順。デッキは枚数だけを別に出す。 */
export const zoneOrder: readonly BoardZone[] = [
  'hand', 'monster', 'extraMonster', 'spellTrap', 'fieldSpell', 'graveyard', 'banished', 'extra',
];

/** 枠の番号（1 始まり）と表裏・表示形式を、カード名の後ろの補足にする。 */
export function describeLocation(location: Location): string[] {
  const slot = 'slot' in location ? [messages.slot(location.slot + 1)] : [];
  switch (location.zone) {
    case 'monster':
    case 'extraMonster':
      return [...slot, messages.monsterPositions[`${location.face}/${location.position}`]];
    case 'spellTrap':
      return [...slot, messages.faces[location.face],
        ...(location.position === 'pendulum' ? [messages.pendulumScale] : [])];
    case 'fieldSpell':
    case 'extra':
      return [messages.faces[location.face]];
    case 'banished':
      return location.face === 'down' ? [messages.faces.down] : [];
    default:
      return [];
  }
}

// この段階で入力するのは自分の展開だけなので、自分の側のカードを並べる。
function isOwnSide(location: Location) {
  if ('controller' in location) return location.controller === 'self';
  if ('player' in location) return location.player !== 'opponent';
  return true;
}

function readSlot({ location }: { location: Location }) {
  return 'slot' in location ? location.slot : 0;
}

// エクストラデッキは同じ名前・向きのカードを枚数付きの 1 行にまとめる。
function groupSame(rows: readonly ZoneRow[]): ZoneRow[] {
  const groups = new Map<string, { row: ZoneRow; count: number }>();
  for (const row of rows) {
    const key = JSON.stringify([row.name, row.notes]);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { row, count: 1 });
  }
  return [...groups.values()].map(({ row, count }) => (count > 1
    ? { ...row, notes: [...row.notes, messages.copies(count)] } : row));
}

function toBoardRow(card: BoardCard): ZoneRow {
  const { location } = card;
  const isHidden = location.zone === 'hand' || ('face' in location && location.face === 'down');
  const notes = [...describeLocation(location),
    ...(card.use === 'reserved' ? [messages.notUse] : []),
    ...(card.isPublic && isHidden ? [messages.public] : [])];
  return { key: card.instanceId, name: card.displayName, notes,
    materials: card.materials.map(toBoardRow) };
}

/** projectBoard の各領域を、表示する順・枠の順に並べる。 */
export function listBoardZones(zones: Record<Location['zone'], BoardCard[]>): ZoneView[] {
  return zoneOrder.map(zone => {
    const cards = zones[zone].filter(card => isOwnSide(card.location))
      .sort((left, right) => readSlot(left) - readSlot(right));
    const rows = cards.map(toBoardRow);
    return { zone, rows: zone === 'extra' ? groupSame(rows) : rows };
  });
}

type CardNames = Pick<RouteSession, 'catalog' | 'getCard'>;

// 名前の分かるカードは着地点に記録した名前、それ以外は盤面と同じ「その他」などの呼び方にする。
function nameLandingCard(names: CardNames, card: LandingCard) {
  return card.identity.kind === 'known' ? card.displayName : getBoardCardName(names, card.identity);
}

function toLandingRow(names: CardNames, card: LandingCard, materials: readonly LandingCard[]):
  ZoneRow {
  const notes = [...describeLocation(card.location),
    ...(card.use === 'reserved' ? [messages.notUse] : [])];
  const attached = materials.filter(material => material.location.zone === 'material'
    && material.location.host.instanceId === card.instanceId);
  return { key: card.instanceId, name: nameLandingCard(names, card), notes,
    materials: attached.map(material => toLandingRow(names, material, materials)) };
}

// 裏側のエクストラデッキは着地点に枚数だけがある。枚数を記録していない古い着地点では何も足さない。
function listFaceDownExtra({ faceDownExtraCount }: Landing): ZoneRow[] {
  if (!faceDownExtraCount) return [];
  return [{ key: 'face-down-extra', name: messages.faceDownCount(faceDownExtraCount), notes: [],
    materials: [] }];
}

/**
 * 着地点のカードを領域ごとに並べる。デッキは着地点に含まれない。エクストラデッキは表側のカードの
 * 後ろに、裏側の枚数を 1 行で添える。
 */
export function listLandingZones(names: CardNames, landing: Landing): ZoneView[] {
  const materials = landing.cards.filter(card => card.location.zone === 'material');
  return zoneOrder.map(zone => {
    const cards = landing.cards.filter(card => card.location.zone === zone
      && isOwnSide(card.location)).sort((left, right) => readSlot(left) - readSlot(right));
    const rows = cards.map(card => toLandingRow(names, card, materials));
    if (zone !== 'extra') return { zone, rows };
    return { zone, rows: [...groupSame(rows), ...listFaceDownExtra(landing)] };
  });
}
