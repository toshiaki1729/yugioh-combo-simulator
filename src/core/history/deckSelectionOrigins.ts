import type { Catalog, EffectClause, Selector } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import { getDeckOperands, getLocatedOperands, type RecordedOperation }
  from '../operations/operations';
import { failOperation } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import { confirmDeckSelection, getSelectionSlots } from '../state/confirmDeckSelection';
import type { RecordedChoice } from './chain';
import { getChoiceDeckPlayer, getChoiceForEvaluation } from './chain';
import type { ClauseOutcome } from './history';

/** 抽選結果と公開は観測。移動・召喚・素材には、その操作の直前で選択の裏付けが要る。 */
export function confirmOperationOperands(state: GameState, operation: RecordedOperation,
  catalog: Catalog, actor: Player) {
  const cards = getDeckOperands(operation);
  return confirmDeckSelection(state, cards.map(card => card.player),
    cards.map(card => card.instanceId), catalog, actor);
}

/** 移動後の操作が指す所在を、節の冒頭で選んだ時点の所在として使わない。 */
export function findChoiceTimeOperand(operations: readonly RecordedOperation[], id: InstanceId,
  state?: GameState) {
  const sources = state && (state.identitySources ?? state.cards);
  const originals = sources && new Set(sources.map(card => card.instanceId));
  for (const operation of operations) {
    const located = getLocatedOperands(operation);
    const operand = located.find(card => card.instanceId === id);
    if (operand) return operand;
    if (operation.kind === 'reveal') continue;
    const moved = operation.kind === 'draw' || operation.kind === 'banishTop'
      ? operation.results.flatMap(row => row.kind === 'unknown' ? row.candidates : [row.instanceId])
      : located.map(card => card.instanceId);
    // 別名の枠と元個体は同じ札を指し得る。別々の元個体と分かる移動だけを越える。
    if (moved.some(other => other === id || !originals?.has(other) || !originals.has(id))) return;
  }
}

function inferDeckPlayer(state: GameState | undefined, id: InstanceId,
  selector: Selector | undefined, actor: Player): Player | null | undefined {
  if (selector?.zones.length === 1 && selector.side !== 'either') {
    if (selector.side === 'actor') return actor;
    return actor === 'self' ? 'opponent' : 'self';
  }
  if (!state) return undefined;
  const possible = new Set<Player | null>();
  for (const slot of getSelectionSlots(state, id, actor)) {
    const { location } = state.cards[slot];
    if (selector && !selector.zones.includes(location.zone)) continue;
    if (selector && 'player' in location && selector.side !== 'either'
      && (location.player === actor) !== (selector.side === 'actor')) continue;
    possible.add(location.zone === 'deck' ? location.player : null);
  }
  if (possible.size === 1) return [...possible][0];
  return undefined;
}

function checkNonDeckOrigin(state: GameState, id: InstanceId, actor: Player) {
  const slots = getSelectionSlots(state, id, actor);
  const inDeck = slots.filter(slot => state.cards[slot].location.zone === 'deck');
  if (inDeck.length === slots.length) return failOperation('instance-not-in-origin', id);
  if (inDeck.length) return failOperation('deck-choice-origin-unknown', id);
}

/** 旧記録は操作の移動元か選択条件で復元する。複数の領域が残るなら推測しない。 */
export function resolveChoiceDeckOrigin(state: GameState | undefined,
  recordedChoice: RecordedChoice, clause: ClauseOutcome, actor: Player, definition?: EffectClause,
  allowInference = true, recordOrigin = false) {
  const choice = getChoiceForEvaluation(recordedChoice, 'rejudge');
  const expected = definition?.choices.find(row => row.key === choice.choiceKey);
  const selector = expected && 'minimum' in expected ? expected.selector : undefined;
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
      const operand = findChoiceTimeOperand(clause.operations, id, state);
      const mixed = !selector || selector.zones.length > 1 || selector.side === 'either';
      needsOrigin ||= !!selector && !operand && mixed;
      if (operand) origin = operand.location.zone === 'deck' ? operand.location.player : null;
      else if (!mixed || allowInference) origin = inferDeckPlayer(state, id, selector, actor);
    }
    if (origin === undefined) return failOperation('deck-choice-origin-unknown', id);
    if (origin === null && selector?.zones.length === 1) {
      return failOperation('selector-mismatch', id, ['zone']);
    }
    if (state && origin === null) {
      const issue = checkNonDeckOrigin(state, id, actor);
      if (issue) return issue;
    }
    players.push(origin);
  }
  const first = players[0];
  const fromDeck = recordOrigin && first && players.every(player => player === first)
    ? first : players;
  return { ok: true, choice: { ...choice, fromDeck },
    needsOrigin: recordOrigin || needsOrigin } as const;
}
