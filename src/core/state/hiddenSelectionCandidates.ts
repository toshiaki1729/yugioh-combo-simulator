import type { Catalog } from '../catalog/definitions';
import type { Player } from '../identifiers';
import { selectLocatedInstance } from '../operations/deckObservations';
import type { LocatedCard, Location } from './cards';
import type { GameState } from './gameState';
import { confirmHiddenSelection, getHiddenOrigin } from './confirmDeckSelection';
import { getCandidates } from './instanceAssignments';
import { CURRENT_EVALUATOR_VERSION } from '../history/history';

/** ドロー結果の枠を保ったまま、選ぶ側がその領域にあると証明できる元個体を加える。 */
export function listSelectionCards(state: GameState, catalog: Catalog, actor: Player,
  zones: readonly Location['zone'][]) {
  const recorded = state.cards.filter(card => !card.countsOnly);
  if (!state.identitySources || !(zones.includes('hand') || zones.includes('deck'))) {
    return recorded;
  }
  const sources = new Map(state.identitySources.map(card => [card.instanceId, card]));
  const onBoard = new Set(state.cards.map(card => card.instanceId));
  const tried = new Set<string>();
  const cards = [...recorded];
  for (const slot of recorded) {
    const { location } = slot;
    if ((location.zone !== 'hand' && location.zone !== 'deck') || !zones.includes(location.zone)) {
      continue;
    }
    for (const id of getCandidates(slot, 'actual')) {
      if (onBoard.has(id)) continue;
      const key = JSON.stringify([id, location.zone, location.player]);
      if (tried.has(key)) continue;
      tried.add(key);
      const original = sources.get(id);
      if (original?.identity.kind !== 'known') continue;
      if (confirmHiddenSelection(state, [getHiddenOrigin(location)], [id], catalog, actor).ok) {
        cards.push({ ...original, location, knownTo: [actor] });
      }
    }
  }
  return cards;
}

/** 手札にあると分かった代表を発動元として照合する間だけ、盤面にその個体を結び付ける。 */
export function projectHandSource(state: GameState, source: LocatedCard, catalog: Catalog,
  actor: Player): GameState {
  const { instanceId, location } = source;
  if (location.zone !== 'hand' || state.cards.some(card => card.instanceId === instanceId
    && card.location.zone === 'hand' && card.location.player === location.player)) return state;
  const proof = confirmHiddenSelection(state, [location], [instanceId], catalog, actor);
  if (!proof.ok) return state;
  const next = { ...proof.value, players: { ...proof.value.players } };
  return selectLocatedInstance(next, source, [actor], CURRENT_EVALUATOR_VERSION) ? state : next;
}
