import { checkReservedInstance, type CardIdentity, type GameState, type HandUse,
  type Location } from '../core';
import { countDeckInventory } from './deckInventory';
import { getAnonymousLabel, getNamedLabel } from '../opening/openingMessages';
import { moveMessages } from './moveMessages';
import type { RouteSession } from './routeSession';

type Card = GameState['cards'][number];
type CardNames = Pick<RouteSession, 'catalog' | 'getCard'>;

/** 定義名を優先し、無名枠・抽選結果も区別して表示する。 */
export function getBoardCardName({ catalog, getCard }: CardNames, identity: CardIdentity) {
  if (identity.kind === 'anonymous') return getAnonymousLabel(identity.attributes);
  if (identity.kind === 'unresolved') return moveMessages.unknown;
  return catalog.cards.find(card => card.konamiId === identity.konamiId)?.name
    ?? getNamedLabel(identity.konamiId, getCard);
}

/** 所在には枠・表示形式・素材の重ね先を含める。 */
export interface BoardCard extends Pick<Card, 'instanceId' | 'owner' | 'location' | 'knownTo'> {
  displayName: string;
  use?: HandUse;
  isPublic: boolean;
  materials: BoardCard[];
}

/** 各領域の個体と素材、両者のメインデッキの内訳を現在の盤面から読む。 */
export function projectBoard({ state, catalog, getCard }: Pick<RouteSession,
  'state' | 'catalog' | 'getCard'>) {
  const zones: Record<Location['zone'], BoardCard[]> = { deck: [], hand: [], monster: [],
    extraMonster: [], spellTrap: [], fieldSpell: [], material: [], extra: [], side: [],
    graveyard: [], banished: [] };
  const byOccurrence = new Map<string, BoardCard>();
  const decks = { self: countDeckInventory(state, 'self'),
    opponent: countDeckInventory(state, 'opponent') };
  for (const { instanceId, identity, location, owner, knownTo } of state.cards) {
    const row: BoardCard = { instanceId, location, owner, knownTo, materials: [],
      displayName: getBoardCardName({ catalog, getCard }, identity),
      isPublic: knownTo.includes('self') && knownTo.includes('opponent') };
    if (location.zone === 'hand') {
      row.use = checkReservedInstance(state, instanceId, [], 'reserved-hand-choice')
        ? 'reserved' : 'available';
    }
    zones[location.zone].push(row);
    if ('occurrenceId' in location) byOccurrence.set(location.occurrenceId, row);
  }
  for (const row of zones.material) {
    if (row.location.zone === 'material') {
      byOccurrence.get(row.location.host.occurrenceId)?.materials.push(row);
    }
  }
  return { zones, decks };
}
