import { checkReservedInstance, getKnownCardName, nameDiagnosticCard, unnamedCardsDiagnostic,
  type CardIdentity, type Diagnostic, type GameState, type HandUse,
  type Location } from '../core';
import { countDeckInventory } from './deckInventory';
import { getAnonymousLabel } from '../opening/openingMessages';
import { moveMessages } from './moveMessages';
import type { RouteSession } from './routeSession';

type Card = GameState['cards'][number];
type CardNames = Pick<RouteSession, 'catalog' | 'getCard'>;
type DiagnosticHistory = Pick<RouteSession, 'catalog' | 'getCard' | 'nodes'>
  & { actions: readonly Pick<RouteSession['actions'][number], 'nodeIds'>[] };

function completeDeckActionHistory(session: DiagnosticHistory, state: GameState): GameState {
  const history = state.history;
  if (!history?.some(step => !step.recordsDeckActions)) return state;
  const nodes = new Map(session.nodes.map(row => [row.executable.id, row]));
  const actions = state.recordedDeckActions ?? [];
  const recorded = [];
  for (const step of history) {
    if (step.recordsDeckActions) {
      recorded.push(...actions.filter(action => action.nodeId === step.nodeId));
      continue;
    }
    const node = nodes.get(step.nodeId);
    if (!node) return state;
    for (const op of node.executable.clauses.flatMap(clause => clause.operations)) {
      if (op.kind === 'draw' || op.kind === 'banishTop') recorded.push({
        kind: op.kind, player: op.player, nodeId: step.nodeId,
        results: op.results.map(result => result.kind === 'unknown' ? result.resultId : null),
      });
    }
  }
  const used = new Set(history.map(step => step.nodeId));
  recorded.push(...actions.filter(action => !action.nodeId || !used.has(action.nodeId)));
  return { ...state, recordedDeckActions: recorded, history: undefined };
}

/** 定義名を優先し、無名枠・抽選結果も区別して表示する。 */
export function getBoardCardName({ catalog, getCard }: CardNames, identity: CardIdentity,
  fallback: string = moveMessages.unknown) {
  if (identity.kind === 'anonymous') return getAnonymousLabel(identity.attributes);
  if (identity.kind === 'unresolved') return fallback;
  return getKnownCardName(catalog, identity.konamiId, getCard(identity.konamiId)?.name)
    ?? fallback;
}

/** 候補や試算でも、確定した手順と同じ盤面の表示名を使う。 */
export function describeRouteDiagnostic<T extends Diagnostic>(session: DiagnosticHistory,
  state: GameState, diagnostic: T) {
  const named = nameDiagnosticCard(diagnostic, state, session.catalog,
    identity => getBoardCardName(session, identity));
  const { unnamedCardIds } = named;
  if (!unnamedCardIds?.length) return named;
  const withoutMove = unnamedCardsDiagnostic(state, unnamedCardIds);
  const complete = completeDeckActionHistory(session, state);
  const withMove = unnamedCardsDiagnostic(complete, unnamedCardIds, named.path, nodeId => {
    const index = session.actions.findIndex(action => action.nodeIds.includes(nodeId));
    const node = session.nodes.find(row => row.executable.id === nodeId);
    if (index >= 0 && node) return moveMessages.unnamedDeckMove(index + 1, node.historical.summary);
  });
  return { ...named, reason: named.reason.replace(withoutMove.reason, withMove.reason) };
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
