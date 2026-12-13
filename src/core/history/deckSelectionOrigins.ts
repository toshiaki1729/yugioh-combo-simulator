import type { Catalog, EffectClause, Selector } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import { getLocatedOperands, type RecordedOperation }
  from '../operations/operations';
import { failOperation } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import { confirmHiddenSelection, couldSelectSameCard, getHiddenOrigin, getSelectionSlots }
  from '../state/confirmDeckSelection';
import type { RecordedChoice } from './chain';
import { getChoiceDeckPlayer, getChoiceForEvaluation } from './chain';
import type { ClauseOutcome } from './history';

/** 抽選結果と公開は観測。移動・召喚・素材には、その操作の直前で選択の裏付けが要る。 */
export function confirmOperationOperands(state: GameState, operation: RecordedOperation,
  catalog: Catalog, actor: Player, evaluator?: string) {
  const cards = operation.kind === 'reveal' ? [] : getLocatedOperands(operation);
  const origins = cards.map(card => getHiddenOrigin(card.location));
  return confirmHiddenSelection(state, origins, cards.map(card => card.instanceId), catalog, actor,
    evaluator);
}

/** 移動後の操作が指す所在を、節の冒頭で選んだ時点の所在として使わない。 */
export function findChoiceTimeOperand(operations: readonly RecordedOperation[], id: InstanceId,
  state?: GameState, actor: Player = 'self', evaluator = '6') {
  for (const operation of operations) {
    const located = getLocatedOperands(operation);
    const operand = located.find(card => card.instanceId === id);
    if (operand) return operand;
    if (operation.kind === 'reveal') continue;
    if ((operation.kind === 'draw' || operation.kind === 'banishTop')
      && operation.results.some(row => row.kind === 'unknown' && row.resultId === id)) return;
    const moved = operation.kind === 'draw' || operation.kind === 'banishTop'
      ? operation.results.flatMap(row => row.kind === 'unknown' ? row.candidates : [row.instanceId])
      : located.map(card => card.instanceId);
    // 別名の枠と元個体は同じ札を指し得る。別々の元個体と分かる移動だけを越える。
    if (moved.some(other => other === id || !state
      || couldSelectSameCard(state, id, other, actor, evaluator)
      || couldSelectSameCard(state, id, other, 'actual', evaluator))) return;
  }
}

function inferDeckPlayer(state: GameState | undefined, id: InstanceId,
  selector: Selector | undefined, actor: Player, evaluator: string): Player | null | undefined {
  if (selector?.zones.length === 1 && selector.side !== 'either') {
    if (selector.side === 'actor') return actor;
    return actor === 'self' ? 'opponent' : 'self';
  }
  if (!state) return undefined;
  const possible = new Set<Player | null>();
  for (const slot of getSelectionSlots(state, id, actor, evaluator)) {
    const { location } = state.cards[slot];
    if (selector && !selector.zones.includes(location.zone)) continue;
    if (selector && 'player' in location && selector.side !== 'either'
      && (location.player === actor) !== (selector.side === 'actor')) continue;
    possible.add(location.zone === 'deck' ? location.player : null);
  }
  if (possible.size === 1) return [...possible][0];
  return undefined;
}

function checkNonDeckOrigin(state: GameState, id: InstanceId, actor: Player,
  hand: Player | null, evaluator: string, catalog?: Catalog) {
  const slots = getSelectionSlots(state, id, actor, evaluator);
  const inDeck = slots.filter(slot => state.cards[slot].location.zone === 'deck');
  if (inDeck.length === slots.length) return failOperation('instance-not-in-origin', id);
  if (!inDeck.length) return;
  if (hand && catalog && confirmHiddenSelection(state, [{ zone: 'hand', player: hand }], [id],
    catalog, actor, evaluator).ok) return;
  return failOperation('deck-choice-origin-unknown', id);
}

/** 旧記録は操作の移動元か選択条件で復元する。複数の領域が残るなら推測しない。 */
function resolveDeckOrigin(state: GameState | undefined,
  choice: RecordedChoice, clause: ClauseOutcome, actor: Player, selector: Selector | undefined,
  allowInference: boolean, recordOrigin: boolean, evaluator: string) {
  if (!('cards' in choice)) {
    return { ok: true, choice } as const;
  }
  if (selector && !selector.zones.includes('deck')) {
    if (choice.fromDeck) return { ok: true, choice } as const;
    return { ok: true, choice: { ...choice, fromDeck: choice.cards.map(() => null) },
      needsOrigin: recordOrigin } as const;
  }
  const players: (Player | null)[] = [];
  let needsOrigin = false;
  for (const [i, id] of choice.cards.entries()) {
    let origin = getChoiceDeckPlayer(choice.fromDeck, i);
    if (origin === undefined) {
      const operand = findChoiceTimeOperand(clause.operations, id, state, actor, evaluator);
      const mixed = !selector || selector.zones.length > 1 || selector.side === 'either';
      needsOrigin ||= !!selector && !operand && mixed;
      if (operand) origin = operand.location.zone === 'deck' ? operand.location.player : null;
      else if (!mixed || allowInference) {
        origin = inferDeckPlayer(state, id, selector, actor, evaluator);
      }
    }
    if (origin === undefined) return failOperation('deck-choice-origin-unknown', id);
    if (origin === null && selector?.zones.length === 1) {
      return failOperation('selector-mismatch', id, ['zone']);
    }
    players.push(origin);
  }
  const first = players[0];
  const fromDeck = recordOrigin && first && players.every(player => player === first)
    ? first : players;
  return { ok: true, choice: { ...choice, fromDeck },
    needsOrigin: recordOrigin || needsOrigin } as const;
}

function getHandOrigin(state: GameState | undefined, id: InstanceId, selector: Selector | undefined,
  actor: Player, clause: ClauseOutcome, allowInference: boolean, evaluator: string) {
  if (selector && !selector.zones.includes('hand')) return { player: null };
  const operand = findChoiceTimeOperand(clause.operations, id, state, actor, evaluator);
  if (operand) {
    const { location } = operand;
    return { player: location.zone === 'hand' ? location.player : null };
  }
  const zones = selector?.zones.filter(zone => zone !== 'deck');
  if (zones?.length === 1 && selector && selector.side !== 'either') {
    const other: Player = actor === 'self' ? 'opponent' : 'self';
    return { player: selector.side === 'actor' ? actor : other };
  }
  const possible = new Set<Player | null>();
  if (state && allowInference) {
    for (const slot of getSelectionSlots(state, id, actor, evaluator)) {
      const { location } = state.cards[slot];
      if (location.zone === 'deck' || (zones && !zones.includes(location.zone))) continue;
      if (location.zone === 'hand' && selector && selector.side !== 'either'
        && (location.player === actor) !== (selector.side === 'actor')) continue;
      possible.add(location.zone === 'hand' ? location.player : null);
    }
  }
  return { player: possible.size === 1 ? [...possible][0] : undefined, inferred: true };
}

/** デッキ以外の選択は、当時の手札の持ち主まで復元してから照合する。 */
export function resolveChoiceDeckOrigin(state: GameState | undefined, recorded: RecordedChoice,
  clause: ClauseOutcome, actor: Player, definition?: EffectClause,
  allowInference = true, recordOrigin = false, catalog?: Catalog, evaluator = '6') {
  const entry = definition?.choices.find(row => row.key === recorded.choiceKey);
  const selector = entry && 'minimum' in entry ? entry.selector : undefined;
  const result = resolveDeckOrigin(state, getChoiceForEvaluation(recorded, 'rejudge'), clause,
    actor, selector, allowInference, recordOrigin, evaluator);
  if (!result.ok || !('cards' in result.choice)) return result;
  const { choice } = result;
  const hands: (Player | null)[] = [];
  let inferred = false;
  for (const [i, id] of choice.cards.entries()) {
    const deck = getChoiceDeckPlayer(choice.fromDeck, i);
    const pinned = choice.fromHand?.[i];
    const origin = deck ? { player: null } : getHandOrigin(state, id, selector, actor, clause,
      allowInference, evaluator);
    if (pinned !== undefined && !origin.inferred && pinned !== origin.player) {
      return failOperation('selector-mismatch', id, ['zone']);
    }
    const player = pinned !== undefined ? pinned : origin.player;
    if (state && !deck && (!selector || selector.zones.includes('deck'))) {
      const issue = checkNonDeckOrigin(state, id, actor, player ?? null, evaluator, catalog);
      if (issue) return issue;
    }
    if (player === undefined) return failOperation('hand-choice-origin-unknown', id);
    if (deck && player) return failOperation('selector-mismatch', id, ['zone']);
    if (pinned === null && state && !deck) {
      const slots = getSelectionSlots(state, id, actor, evaluator);
      if (slots.some(i => state.cards[i].location.zone === 'hand')) {
        return failOperation('hand-choice-origin-unknown', id);
      }
    }
    hands.push(player);
    inferred ||= !!origin.inferred;
  }
  const resolved = { ...choice, fromHand: hands };
  const { fromHand, ...implicit } = choice;
  return { ...result, choice: resolved, storedChoice: inferred ? resolved : implicit,
    needsOrigin: result.needsOrigin || (recordOrigin && (inferred || !!fromHand)) } as const;
}
