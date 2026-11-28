import type { Catalog, ClauseAction, EffectClause, EffectDefinition, Selector }
  from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import { matchesRecord } from '../decoding/recordEquality';
import type { InstanceId, Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import type { GameState } from '../state/gameState';
import { matchesLocation } from '../state/locations';
import { selectLocatedInstance } from '../operations/deckObservations';
import type { LocatedCard } from '../state/cards';
import type { ClauseOutcome } from './history';
import type { ChainLink, RecordedChoice } from './chain';
import { failOperation } from '../operations/operationMessages';

type Operation = ClauseOutcome['operations'][number];

/** 今の盤面で選んだ個体を照合する。素材の側は重ね先のコントローラーで決まる。 */
function checkSelectedCard(state: GameState, selector: Selector, id: InstanceId,
  catalog: Catalog, actor: Player, source?: LocatedCard, origin?: LocatedCard,
  declaredName?: number, triggerSource?: LocatedCard | null) {
  let card = state.cards.find(entry => entry.instanceId === id);
  if (origin && (!card || !matchesLocation(card.location, origin.location)
    || card.identity.kind === 'unresolved')) {
    const draft = { ...state, players: { ...state.players } };
    const issue = selectLocatedInstance(draft, origin, []);
    if (issue) return issue;
    card = draft.cards.find(entry => entry.instanceId === id);
  }
  if (!card) return failOperation('instance-not-in-origin', id);
  return checkSelector(state, selector, card, catalog, actor, source, declaredName, triggerSource);
}

/** 宣言した選択肢、対象の個体、枚数の範囲を記録と照合する。 */
export function checkChoiceShape(definition: EffectClause, clause: ClauseOutcome) {
  const seen = new Set<string>();
  for (const choice of clause.choices) {
    const expected = definition.choices.find(entry => entry.key === choice.choiceKey);
    if (!expected || expected.kind !== choice.kind || seen.has(choice.choiceKey)) return 'choice';
    seen.add(choice.choiceKey);
    if (expected.kind === 'option' && choice.kind === 'option'
      && !expected.optionKeys.includes(choice.optionKey)) return 'choice';
    if (!('cards' in choice) || !('minimum' in expected)) continue;
    if (new Set(choice.cards).size !== choice.cards.length) return 'choice';
    if (choice.cards.length < expected.minimum || choice.cards.length > expected.maximum) {
      return 'quantity';
    }
  }
  if (clause.status === 'applied' || clause.operations.length > 0) {
    const missing = definition.choices.find(choice => !seen.has(choice.key));
    if (missing) return { missingChoiceKey: missing.key };
  }
}

/** 各節の選択時点で、その個体が指定された条件に合うか調べる。 */
export function checkChoiceSelectors(state: GameState, definition: EffectClause,
  clause: ClauseOutcome, catalog: Catalog, actor: Player, source?: LocatedCard,
  declaredName?: number, triggerSource?: LocatedCard | null) {
  for (const [index, choice] of clause.choices.entries()) {
    if (!('cards' in choice)) continue;
    const expected = definition.choices.find(entry => entry.key === choice.choiceKey);
    if (!expected || !('minimum' in expected)) continue;
    for (const [position, id] of choice.cards.entries()) {
      const selected = clause.operations.find(op => 'card' in op && op.card.instanceId === id);
      const origin = selected && 'card' in selected ? selected.card : undefined;
      const issue = checkSelectedCard(state, expected.selector, id, catalog, actor, source, origin,
        declaredName, triggerSource);
      if (issue) return { ...issue, diagnostic: { ...issue.diagnostic,
        path: [index, 'cards', position] } };
    }
  }
}

/** 操作の対象を、素材や効果無効の記録からも同じ個体として参照する。 */
export function getOperationSubject(operation: Operation) {
  if ('card' in operation) return operation.card.instanceId;
  if (operation.kind === 'detach') return operation.material;
  if (operation.kind === 'negateInstance') return operation.occurrence.instanceId;
}

function getSubjectCandidates(operation: Operation): readonly InstanceId[] {
  if (operation.kind === 'draw' || operation.kind === 'banishTop') {
    return operation.results.flatMap(result =>
      result.kind === 'unknown' ? result.candidates : [result.instanceId]);
  }
  const subject = getOperationSubject(operation);
  return subject === undefined ? [] : [subject];
}

function checkSummonMaterials(requirement: Extract<ClauseAction, { kind: 'summon' }>['materials'],
  clause: ClauseOutcome, earlier: readonly RecordedChoice[], hasMaterialRules: boolean) {
  const choices = [...earlier, ...clause.choices].filter(choice =>
    choice.choiceKey === requirement?.choiceKey);
  if (requirement && (choices.length !== 1 || !('cards' in choices[0]))) return 'choice';
  const selected = choices[0];
  const materials = new Set(selected && 'cards' in selected ? selected.cards : []);
  for (const op of clause.operations) {
    if (op.kind !== 'summon') return 'operation';
    const chosen = op.materials.filter(({ card }) => !(hasMaterialRules && op.method === 'xyz'
      && card.location.zone === 'material' && materials.has(card.location.host.instanceId)
      && !materials.has(card.instanceId)));
    const ids = new Set(chosen.map(material => material.card.instanceId));
    if (chosen.length !== materials.size || ids.size !== materials.size) return 'quantity';
    if (chosen.some(({ card }) => !materials.has(card.instanceId))) return 'choice';
    for (const { card, to } of op.materials) {
      // ペンデュラムかどうかと、重ね直す素材の実際の重ね先は盤面の適用時に照合する。
      if (hasMaterialRules && requirement?.to === 'graveyard' && 'occurrenceId' in card.location
        && to.zone === 'extra' && to.face === 'up') continue;
      if (to.zone !== requirement?.to || (requirement.face
        && (!('face' in to) || to.face !== requirement.face))) return 'operation';
    }
  }
}

/** 節が処理する個体は、同じ節か先行する節で選ばれた個体に限る。 */
export function checkQuantity(action: ClauseAction | undefined, clause: ClauseOutcome,
  subjectChoice?: string, earlier: readonly RecordedChoice[] = [], search?: readonly InstanceId[],
  hasDeckRemoval = false, hasMaterialRules = false) {
  if (!action && !subjectChoice) return;
  const subjects = subjectChoice
    ? [...earlier, ...clause.choices].filter(choice => choice.choiceKey === subjectChoice)
    : clause.choices.filter(choice => 'cards' in choice
      && !(action?.kind === 'summon' && choice.choiceKey === action.materials?.choiceKey));
  const [selected] = subjects;
  if (subjectChoice) {
    const ids = clause.operations.flatMap(getSubjectCandidates);
    if (!action && !ids.length) return;
    if (subjects.length !== 1 || !('cards' in selected)
      || ids.some(id => !selected.cards.includes(id))) return 'choice';
  }
  if (!action) return;
  if (subjects.length > 1 && 'selector' in action) return 'choice';
  if (action.kind === 'draw' || action.kind === 'banishTop') {
    const wrongCount = clause.operations.some(op =>
      op.kind === action.kind && op.results.length !== action.count);
    if (wrongCount) {
      return 'quantity';
    }
  }
  if (action.kind === 'choose' || action.kind === 'checkPresence') {
    return clause.operations.length ? 'operation' : undefined;
  }
  if (action.kind === 'restrict' && action.restriction.starts === 'fieldEntry') {
    // 同じ効果を持つ個体が同時に場に出た場合は、登場ごとに制約を記録する。
    return clause.status === 'applied' && !clause.operations.length ? 'quantity' : undefined;
  }
  let cards: readonly InstanceId[] | undefined;
  if ('selector' in action && selected && 'cards' in selected) cards = selected.cards;
  if (action.kind === 'reveal' && search) cards = search;
  const count = cards?.length ?? 1;
  if (hasDeckRemoval && clause.status === 'failed' && clause.operations.length === count) {
    return 'outcome';
  }
  if (clause.operations.length > count || (clause.status === 'applied'
    && clause.operations.length !== count)) return 'quantity';
  if (cards) {
    const ids = clause.operations.map(getOperationSubject);
    const selectedCards = new Set(cards);
    if (new Set(ids).size !== ids.length || ids.some(id => !id || !selectedCards.has(id))) {
      return 'choice';
    }
  }
  if (action.kind === 'summon') {
    return checkSummonMaterials(action.materials, clause, earlier, hasMaterialRules);
  }
}

function matchesSide(player: Player | null, side: 'actor' | 'other' | undefined, actor: Player) {
  return side === 'other' ? player !== null && player !== actor : player === actor;
}

function matchesAction(action: ClauseAction, operation: Operation, actor: Player) {
  if (action.kind === 'restrict') return operation.kind === 'applyRestriction'
    && matchesRecord(operation.restriction.definition, action.restriction);
  if (action.kind !== operation.kind) return false;
  switch (operation.kind) {
    case 'move': {
      if (action.kind !== 'move' || action.reason !== operation.reason
        || action.cause !== operation.cause
        || action.to !== (operation.replacedBy ? 'graveyard' : operation.to.zone)) return false;
      const { to } = operation;
      if (action.destinationFace && (!('face' in to) || to.face !== action.destinationFace)) {
        return false;
      }
      if ('controller' in to) return matchesSide(to.controller, action.destinationSide, actor);
      if (action.destinationSide || action.reason === 'addToHand'
        || (action.reason === 'place' && to.zone === 'deck')) {
        return 'player' in to && matchesSide(to.player, action.destinationSide, actor);
      }
      return true;
    }
    case 'summon': return action.kind === 'summon' && action.method === operation.method
      && matchesSide(operation.to.controller, action.destinationSide, actor)
      && action.treatedAs === operation.treatedAs && !!action.asMonster === !!operation.asMonster;
    case 'reveal': return action.kind === 'reveal' && (!action.recipient
      || matchesSide(operation.toPlayer, action.recipient, actor));
    case 'shuffle': return action.kind === 'shuffle' && (!action.ruleDeck
      || matchesSide(operation.player, action.ruleDeck, actor));
    case 'payLifePoints':
      return action.kind === 'payLifePoints' && action.amount === operation.amount
        && matchesSide(operation.player, action.payer, actor);
    case 'negateInstance': return action.kind === 'negateInstance'
      && action.duration === operation.duration
      && action.resetsWhenFaceDown === operation.resetsWhenFaceDown
      && action.negatesPendingAfterDeparture === operation.negatesPendingAfterDeparture;
    default: return true;
  }
}

/** 操作の種類・支払う側・例外の出典は、盤面を動かす前に照合できる。 */
export function matchesRecordedAction(action: ClauseAction, operation: Operation, actor: Player,
  catalog: Catalog, effect: EffectDefinition, clauseKey: string, respondedLink?: ChainLink) {
  if (!matchesAction(action, operation, actor)) return false;
  if ('link' in action && action.link === 'respondedLink') {
    return 'linkId' in operation && operation.linkId === respondedLink?.id;
  }
  const citation = operation.kind === 'summon' ? operation.asMonster
    : operation.kind === 'move' && operation.placementEffect;
  return !citation || (citation.clauseKey === clauseKey
    && findEffectDefinition(catalog, citation.effect) === effect);
}

/** 操作の直前の盤面で、処理する個体と発動元を照合する。 */
export function checkActionSelector(state: GameState, action: ClauseAction, operation: Operation,
  catalog: Catalog, actor: Player, link?: ChainLink, declaredName?: number,
  triggerSource?: LocatedCard | null) {
  const id = getOperationSubject(operation);
  if (id && 'selector' in action) {
    const origin = 'card' in operation ? operation.card : undefined;
    const failure = checkSelectedCard(state, action.selector, id, catalog, actor, link?.source,
      origin, declaredName, triggerSource);
    if (failure) {
      let field = 'card';
      if (operation.kind === 'detach') field = 'material';
      if (operation.kind === 'negateInstance') field = 'occurrence';
      return { ...failure, diagnostic: { ...failure.diagnostic, path: [field] } };
    }
  }
}
