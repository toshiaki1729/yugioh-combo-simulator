import type { Landing, LandingCard, Location } from '../../core';
import type { BoardCard, RouteSession } from '../../moves';
import { editScreenMessages } from './editScreenMessages';
import { nameRouteCard } from './cardNames';
import { routeScreenMessages as messages, type BoardZone } from './routeScreenMessages';

/** 領域の中の 1 行。素材は重ね先の行の下に入れる。 */
export interface ZoneRow {
  key: string;
  name: string;
  notes: readonly string[];
  materials: readonly ZoneRow[];
}

/** 見出しを付けて並べる 1 つの領域。side が opponent なら相手の領域。 */
export interface ZoneView {
  zone: BoardZone;
  side: 'self' | 'opponent';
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

/** 場のカードはコントロールする側、場の外のカードはその領域の持ち主で、相手の側かを決める。 */
export function isOpponentSide(location: Location) {
  if ('controller' in location) return location.controller === 'opponent';
  if ('player' in location) return location.player === 'opponent';
  return false;
}

// 自分の領域はすべて出す。相手の領域は、分岐で相手が発動したカードなど、カードがある領域だけを
// 自分の領域の後ろに出す（相手のカードが無い盤面は、これまでと同じ表示になる）。
function listSides<T extends { location: Location }>(cards: readonly T[],
  toRows: (zone: BoardZone, cards: T[], side: ZoneView['side']) => ZoneRow[]): ZoneView[] {
  const views = (['self', 'opponent'] as const).flatMap(side => zoneOrder.map(zone => {
    const inZone = cards.filter(card => card.location.zone === zone
      && isOpponentSide(card.location) === (side === 'opponent'))
      .sort((left, right) => readSlot(left) - readSlot(right));
    return { zone, side, rows: toRows(zone, inZone, side) };
  }));
  return views.filter(view => view.side === 'self' || view.rows.length > 0);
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

function toBoardRow(card: BoardCard, unknown: ReadonlySet<string>): ZoneRow {
  const { location } = card;
  const isHidden = location.zone === 'hand' || ('face' in location && location.face === 'down');
  const notes = [...describeLocation(location),
    ...(card.use === 'reserved' ? [messages.notUse] : []),
    ...(card.isPublic && isHidden ? [messages.public] : [])];
  const name = unknown.has(card.instanceId) ? editScreenMessages.unknownCard : card.displayName;
  return { key: card.instanceId, name, notes,
    materials: card.materials.map(material => toBoardRow(material, unknown)) };
}

/**
 * projectBoard の各領域を、表示する順・枠の順に並べる。unknown は「不明なカード」と呼ぶ個体
 * （相手が引いたカードなど）。
 */
export function listBoardZones(zones: Record<Location['zone'], BoardCard[]>,
  unknown: ReadonlySet<string> = new Set()): ZoneView[] {
  return listSides(zoneOrder.flatMap(zone => zones[zone]), (zone, cards) => {
    const rows = cards.map(card => toBoardRow(card, unknown));
    return zone === 'extra' ? groupSame(rows) : rows;
  });
}

type CardNames = Pick<RouteSession, 'catalog' | 'getCard'>;

// 名前の分かるカードは着地点に記録した名前、それ以外は盤面と同じ「その他」などの呼び方にする。
function nameLandingCard(names: CardNames, card: LandingCard) {
  return card.identity.kind === 'known' ? card.displayName : nameRouteCard(names, card);
}

/** 比較などで領域の見出しの外に並べる着地点のカード。名前の後ろに場所と「使わない」を添える。 */
export function describeLandingCard(names: CardNames, card: LandingCard,
  place: (location: Location) => string) {
  const notes = [place(card.location), ...(card.use === 'reserved' ? [messages.notUse] : [])];
  return `${nameLandingCard(names, card)}（${notes.join('・')}）`;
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
  return listSides(landing.cards, (zone, cards, side) => {
    const rows = cards.map(card => toLandingRow(names, card, materials));
    if (zone !== 'extra') return rows;
    // 裏側の枚数は自分のエクストラデッキのもの。
    return [...groupSame(rows), ...(side === 'self' ? listFaceDownExtra(landing) : [])];
  });
}
