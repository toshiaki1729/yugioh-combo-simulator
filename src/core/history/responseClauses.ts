import type { Catalog, ChoiceDefinition, ClauseAction, EffectClause } from '../catalog/definitions';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { buildActivationPlacement } from '../operations/fieldSpellReplacement';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome } from './history';
import { getChoiceDeckPlayer, type ChainLink, type RecordedChoice } from './chain';
import { createTrialOccurrenceId, isField, SPELL_TRAP_ZONE_COUNT } from '../state/locations';
import { getHiddenOrigin } from '../state/confirmDeckSelection';
import { listSelectionCards } from '../state/hiddenSelectionCandidates';
import { chooseResponseCards, selectResponseCards } from './responseSelection';
import { failResponse } from './responseMessages';
import type { OperationFailure } from '../operations/operationMessages';
import { getTargetMinimum } from './mandatoryTargets';
import { buildDeclarationOperations, getDeclaredChoiceName } from './declarationRules';
import { getDeclarationKey } from '../deck/copyRules';

/** 試算が止まった節と、それまでに選んだ内容を診断に残す。 */
export interface ResponseTrialChoices {
  bindings: Set<string>;
  entry?: EffectClause;
}

function* selectCards(state: GameState, entry: Extract<EffectClause, { capability: 'supported' }>,
  choice: Extract<ChoiceDefinition, { minimum: number }>, catalog: Catalog, link: ChainLink,
  payment?: GameState['cards'][number], declaredName?: number):
  Generator<RecordedChoice, OperationFailure | undefined> {
  const subject = entry.subjectChoice ?? entry.choices.find(row => 'minimum' in row)?.key;
  const move = entry.action.kind === 'move' && choice.key === subject && entry.action;
  const requiresSource = !!move && move.selector.relation === 'effectSource';
  const selector = move && move.cause === 'cost' ? { ...choice.selector,
    zones: choice.selector.zones.filter(zone => move.selector.zones.includes(zone)) }
    : choice.selector;
  if (payment) {
    yield recordCards([payment]);
    return;
  }
  const minimum = getTargetMinimum(state, catalog, link, choice, CURRENT_EVALUATOR_VERSION,
    declaredName);
  if (!minimum.ok) return minimum;
  const selected = choice.kind === 'targets' ? { ...selector, forTarget: true } : selector;
  const trials = chooseResponseCards(state, selected, minimum.value, choice.maximum,
    catalog, link, requiresSource && choice.maximum > 0, declaredName);
  for (let next = trials.next(); ; next = trials.next()) {
    if (next.done) return next.value;
    yield recordCards(next.value);
  }

  function recordCards(cards: GameState['cards']): RecordedChoice {
    const mixed = cards.some(card => getHiddenOrigin(card.location))
      && (choice.selector.zones.length > 1 || choice.selector.side === 'either');
    const fromDeck = mixed && cards.map(({ location }) =>
      location.zone === 'deck' ? location.player : null);
    const fromHand = mixed && choice.selector.zones.includes('hand')
      && cards.map(({ location }) => location.zone === 'hand' ? location.player : null);
    return { kind: choice.kind, choiceKey: choice.key, cards: cards.map(card => card.instanceId),
      ...(fromDeck && { fromDeck }), ...(fromHand && { fromHand }) };
  }
}

function placeCard(state: GameState, link: ChainLink, source: LocatedCard,
  zone: 'spellTrap' | 'fieldSpell') {
  const { actor } = link;
  if (isField(source.location) && source.location.zone === zone) {
    return { ...source.location, face: 'up' } as const;
  }
  const placement = { player: actor, controller: actor, face: 'up', position: 'spellTrap',
    occurrenceId: createTrialOccurrenceId(state, link.committedAt, source.instanceId) } as const;
  const occupied = state.cards.map(card => card.location)
    .filter(location => location.zone === zone && location.player === actor);
  if (zone === 'fieldSpell') return { ...placement, zone };
  for (let slot = 0; slot < SPELL_TRAP_ZONE_COUNT; slot++) {
    if (!occupied.some(location => 'slot' in location && location.slot === slot)) {
      return { ...placement, zone, slot };
    }
  }
}

function selectMoveOperands(state: GameState, action: Extract<ClauseAction, { kind: 'move' }>,
  link: ChainLink, selected: RecordedChoice | undefined, catalog: Catalog) {
  if (!selected && action.cause === 'cost' && !action.selector.relation
    && action.selector.zones.includes('hand')) {
    const trial = selectResponseCards(state, action.selector, 1, catalog, link);
    return trial.ok ? trial : failResponse('activation-cost-unverified');
  }
  const choice = selected && 'cards' in selected ? selected : undefined;
  const ids = choice?.cards ?? [link.source.instanceId];
  const candidates = listSelectionCards(state, catalog, link.actor, action.selector.zones);
  const cards = [];
  for (const [i, id] of ids.entries()) {
    const deck = getChoiceDeckPlayer(choice?.fromDeck, i);
    const hand = choice?.fromHand?.[i];
    const card = candidates.find(row => row.instanceId === id
      && (!hand || (row.location.zone === 'hand' && row.location.player === hand))
      && (!deck || (row.location.zone === 'deck' && row.location.player === deck)));
    if (!card) return failResponse('activation-cost-unverified');
    cards.push(card);
  }
  return { ok: true, cards } as const;
}

function buildMove(state: GameState, action: Extract<ClauseAction, { kind: 'move' }>,
  link: ChainLink, selected: RecordedChoice | undefined, catalog: Catalog,
  payment?: GameState['cards'][number]) {
  if (action.selector.relation && action.selector.relation !== 'effectSource') {
    return failResponse('activation-cost-unverified');
  }
  const operands = payment ? { ok: true as const, cards: [payment] }
    : selectMoveOperands(state, action, link, selected, catalog);
  if (!operands.ok) return operands;
  const operations: ClauseOutcome['operations'][number][] = [];
  for (const card of operands.cards) {
    const subject = { instanceId: card.instanceId, location: card.location };
    let to;
    if (action.to === 'graveyard') {
      if (!card.owner) return failResponse('activation-cost-unverified');
      to = { zone: action.to, player: card.owner };
    } else if (action.to === 'deck' && action.reason === 'return' && card.owner) {
      to = { zone: action.to, player: card.owner };
    } else if ((action.to === 'monster' || action.to === 'extraMonster')
      && card.location.zone === action.to && action.destinationFace === 'up'
      && action.reason === 'place' && action.cause === 'cost') {
      to = { ...card.location, face: 'up' } as const;
    } else if (action.to === 'spellTrap' || action.to === 'fieldSpell') {
      if (operands.cards.length > 1 || action.destinationSide === 'other') {
        return failResponse('activation-cost-unverified');
      }
      to = placeCard(state, link, subject, action.to);
      if (!to) return failResponse('activation-slot-missing');
    } else return failResponse('activation-cost-unverified');
    operations.push(...buildActivationPlacement(state, link, { kind: 'move', reason: action.reason,
      cause: action.cause, card: subject, to }));
  }
  return { ok: true, operations } as const;
}

/** 発動時の一つの節でまとめて指定できる選択を列挙する。 */
export function* buildResponseClauses(state: GameState, entry: EffectClause, catalog: Catalog,
  link: ChainLink, options: ReadonlyMap<string, string> | undefined,
  earlier: readonly RecordedChoice[], trial: ResponseTrialChoices,
  payment?: GameState['cards'][number]):
  Generator<OperationFailure | { ok: true; clause: ClauseOutcome }> {
  if (entry.capability !== 'supported') {
    yield failResponse('activation-cost-unverified');
    return;
  }
  for (const choice of entry.choices) {
    if (choice.kind !== 'declareName') trial.bindings.add(choice.key);
  }
  if (entry.subjectChoice !== undefined) trial.bindings.add(entry.subjectChoice);
  yield* bindChoices(entry, []);

  function* bindChoices(row: Extract<EffectClause, { capability: 'supported' }>,
    choices: RecordedChoice[]): ReturnType<typeof buildResponseClauses> {
    const choice = row.choices[choices.length];
    if (!choice) {
      yield bindResponseOperations(state, row, catalog, link, earlier, trial, choices, payment);
      return;
    }
    if (choice.kind === 'option') {
      const optionKey = options?.get(choice.key);
      if (optionKey === undefined) yield failResponse('activation-cost-unverified');
      else {
        yield* bindChoices(row, [...choices, { kind: 'option', choiceKey: choice.key, optionKey }]);
      }
      return;
    }
    if (choice.kind === 'declareName') {
      const source = choice.selector?.relation === 'effectSource'
        && state.cards.find(card => card.instanceId === link.source.instanceId);
      const identity = source && source.identity;
      const names = choice.selector?.konamiIds ?? (identity && identity.kind === 'known'
        ? [getDeclarationKey(state.rulesContext, identity.konamiId)] : undefined);
      if (names?.length !== 1) trial.bindings.add(choice.key);
      if (!names?.length) {
        yield failResponse('activation-cost-unverified');
        return;
      }
      for (const konamiId of names) {
        const name = { kind: 'declareName', choiceKey: choice.key, konamiId } as const;
        yield* bindChoices(row, [...choices, name]);
      }
      return;
    }
    const declaredName = getDeclaredChoiceName([...earlier, ...choices]);
    const selected = selectCards(state, row, choice, catalog, link, payment, declaredName);
    const first = selected.next();
    if (first.done && first.value) yield first.value;
    for (let next = first; !next.done; next = selected.next()) {
      yield* bindChoices(row, [...choices, next.value]);
    }
  }
}

function bindResponseOperations(state: GameState,
  entry: Extract<EffectClause, { capability: 'supported' }>, catalog: Catalog, link: ChainLink,
  earlier: readonly RecordedChoice[], trial: ResponseTrialChoices, choices: RecordedChoice[],
  payment?: GameState['cards'][number]) {
  const { action } = entry;
  const operations: ClauseOutcome['operations'][number][] = [];
  if (action.kind === 'payLifePoints') {
    const other = link.actor === 'self' ? 'opponent' : 'self';
    operations.push({ kind: action.kind, player: action.payer === 'other' ? other : link.actor,
      amount: action.amount });
  } else if (action.kind === 'declareName') {
    const declarations = buildDeclarationOperations(entry, link.actor, choices);
    if (!declarations.length) return failResponse('activation-cost-unverified');
    operations.push(...declarations);
  } else if (action.kind === 'move') {
    const selected = entry.subjectChoice
      ? [...earlier, ...choices].find(choice => choice.choiceKey === entry.subjectChoice)
      : choices.find(choice => 'cards' in choice);
    if (!selected && !action.selector.relation) trial.bindings.add(entry.key);
    const result = buildMove(state, action, link, selected, catalog, payment);
    if (!result.ok) return result;
    operations.push(...result.operations);
  } else if (action.kind !== 'choose') return failResponse('activation-cost-unverified');
  const clause: ClauseOutcome = { clauseKey: entry.key, phase: 'activation', status: 'applied',
    choices, operations };
  return { ok: true, clause } as const;
}
