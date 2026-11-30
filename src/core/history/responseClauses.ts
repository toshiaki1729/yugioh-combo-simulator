import type { Catalog, ChoiceDefinition, ClauseAction, EffectClause } from '../catalog/definitions';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { applyOperation } from '../operations/applyOperations';
import { buildActivationPlacement } from '../operations/fieldSpellReplacement';
import type { ClauseOutcome } from './history';
import { getChoiceDeckPlayer, type ChainLink, type RecordedChoice } from './chain';
import { createFieldOccurrenceId, isField, SPELL_TRAP_ZONE_COUNT } from '../state/locations';
import { getHiddenOrigin } from '../state/confirmDeckSelection';
import { listSelectionCards } from '../state/hiddenSelectionCandidates';
import { selectResponseCards } from './responseSelection';
import { failResponse, responseMessages } from './responseMessages';

/** 試算が止まった節と、それまでに選んだ内容を診断に残す。 */
export interface ResponseTrialChoices {
  bindings: Set<string>;
  entry?: EffectClause;
}

function selectCards(state: GameState, entry: Extract<EffectClause, { capability: 'supported' }>,
  choice: Extract<ChoiceDefinition, { minimum: number }>, catalog: Catalog, link: ChainLink) {
  const subject = entry.subjectChoice ?? entry.choices.find(row => 'minimum' in row)?.key;
  const move = entry.action.kind === 'move' && choice.key === subject && entry.action;
  const requiresSource = !!move && move.selector.relation === 'effectSource';
  const selector = move && move.cause === 'cost' ? { ...choice.selector,
    zones: choice.selector.zones.filter(zone => move.selector.zones.includes(zone)) }
    : choice.selector;
  const trial = selectResponseCards(state, selector, choice.minimum, catalog, link,
    requiresSource && choice.maximum > 0);
  if (!trial.ok) return trial;
  const mixed = trial.cards.some(card => getHiddenOrigin(card.location))
    && (choice.selector.zones.length > 1 || choice.selector.side === 'either');
  const fromDeck = mixed && trial.cards.map(({ location }) =>
    location.zone === 'deck' ? location.player : null);
  const fromHand = mixed && choice.selector.zones.includes('hand')
    && trial.cards.map(({ location }) => location.zone === 'hand' ? location.player : null);
  return { ok: true, choice: { kind: choice.kind, choiceKey: choice.key,
    cards: trial.cards.map(card => card.instanceId),
    ...(fromDeck && { fromDeck }), ...(fromHand && { fromHand }) } } as const;
}

function placeCard(state: GameState, link: ChainLink, source: LocatedCard,
  zone: 'spellTrap' | 'fieldSpell') {
  const { actor } = link;
  const placement = { player: actor, controller: actor, face: 'up', position: 'spellTrap',
    occurrenceId: createFieldOccurrenceId(link.committedAt, 0, source.instanceId) } as const;
  if (isField(source.location) && source.location.zone === zone) {
    return { ...source.location, face: 'up' } as const;
  }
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
  link: ChainLink, selected: RecordedChoice | undefined, catalog: Catalog) {
  if (action.selector.relation && action.selector.relation !== 'effectSource') {
    return failResponse('activation-cost-unverified');
  }
  const operands = selectMoveOperands(state, action, link, selected, catalog);
  if (!operands.ok) return operands;
  const operations: ClauseOutcome['operations'][number][] = [];
  for (const card of operands.cards) {
    const subject = { instanceId: card.instanceId, location: card.location };
    let to;
    if (action.to === 'graveyard') {
      if (!card.owner) return failResponse('activation-cost-unverified');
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

/** 発動時に処理する節だけを、選んだ手札の個体と現在の盤面に結び付ける。 */
function buildResponseClause(state: GameState, entry: EffectClause, catalog: Catalog,
  link: ChainLink, options: ReadonlyMap<string, string> | undefined,
  earlier: readonly RecordedChoice[], trial: ResponseTrialChoices) {
  if (entry.capability !== 'supported') return failResponse('activation-cost-unverified');
  const choices: RecordedChoice[] = [];
  for (const choice of entry.choices) {
    if (choice.kind === 'option') {
      const optionKey = options?.get(choice.key);
      if (optionKey === undefined) return failResponse('activation-cost-unverified');
      choices.push({ kind: 'option', choiceKey: choice.key, optionKey });
    } else if ('minimum' in choice) {
      const selected = selectCards(state, entry, choice, catalog, link);
      if (!selected.ok) return selected;
      choices.push(selected.choice);
    } else return failResponse('activation-cost-unverified');
    trial.bindings.add(choice.key);
  }
  if (entry.subjectChoice !== undefined) trial.bindings.add(entry.subjectChoice);
  const { action } = entry;
  const operations: ClauseOutcome['operations'][number][] = [];
  if (action.kind === 'payLifePoints') {
    const other = link.actor === 'self' ? 'opponent' : 'self';
    operations.push({ kind: action.kind, player: action.payer === 'other' ? other : link.actor,
      amount: action.amount });
  } else if (action.kind === 'move') {
    const selected = entry.subjectChoice
      ? [...earlier, ...choices].find(choice => choice.choiceKey === entry.subjectChoice)
      : choices.find(choice => 'cards' in choice);
    if (!selected && !action.selector.relation) trial.bindings.add(entry.key);
    const result = buildMove(state, action, link, selected, catalog);
    if (!result.ok) return result;
    operations.push(...result.operations);
  } else if (action.kind !== 'choose') return failResponse('activation-cost-unverified');
  const clause: ClauseOutcome = { clauseKey: entry.key, phase: 'activation', status: 'applied',
    choices, operations };
  return { ok: true, clause } as const;
}

type ClauseOptions = Map<string, Map<string, string>>;
type OptionDeclaration = { clauseKey: string; choiceKey: string; optionKeys: readonly string[] };

function* chooseOptions(choices: readonly OptionDeclaration[], selected: ClauseOptions = new Map(),
  index = 0): Generator<ClauseOptions> {
  if (index === choices.length) {
    yield selected;
    return;
  }
  const { clauseKey, choiceKey, optionKeys } = choices[index];
  const local = selected.get(clauseKey) ?? new Map<string, string>();
  selected.set(clauseKey, local);
  for (const key of optionKeys) {
    local.set(choiceKey, key);
    yield* chooseOptions(choices, selected, index + 1);
  }
}

function prepareResponse(state: GameState, link: ChainLink, rows: readonly EffectClause[],
  catalog: Catalog, options: ClauseOptions, trial: ResponseTrialChoices) {
  const draft = { ...state, players: { ...state.players } };
  const clauses: ClauseOutcome[] = [];
  const applied = new Set<string>();
  for (const entry of rows) {
    const { whenOption, requiresApplied } = entry;
    const local = options.get(entry.key);
    const earlier = clauses.flatMap(clause => clause.choices);
    const declared = earlier.find(choice => choice.kind === 'option'
      && choice.choiceKey === whenOption?.choiceKey);
    const value = declared?.kind === 'option' ? declared.optionKey
      : whenOption && local?.get(whenOption.choiceKey);
    const inactive = (requiresApplied && !applied.has(requiresApplied))
      || (whenOption && value !== whenOption.optionKey);
    if (!entry.isMandatory || inactive) {
      if (whenOption) trial.bindings.add(whenOption.choiceKey);
      if (!entry.isMandatory && !inactive) trial.bindings.add(entry.key);
      clauses.push({ clauseKey: entry.key, phase: 'activation', status: 'skipped',
        code: 'not-selected', reason: responseMessages['clause-not-selected'],
        choices: [], operations: [] });
      continue;
    }
    trial.entry = entry;
    const row = buildResponseClause(draft, entry, catalog, link, local, earlier, trial);
    if (!row.ok) return row;
    for (const operation of row.clause.operations) {
      const issue = applyOperation(draft, operation, catalog, link,
        { nodeId: link.committedAt, actor: link.actor, phase: 'activation' });
      if (issue) return issue;
    }
    clauses.push(row.clause);
    applied.add(entry.key);
  }
  return { ok: true, clauses } as const;
}

/** 発動時に宣言できる選択肢の組ごとに、元の盤面から節を試算する。 */
export function* prepareResponses(state: GameState, link: ChainLink, rows: readonly EffectClause[],
  catalog: Catalog) {
  const options = rows.flatMap(entry => entry.choices.flatMap(choice => choice.kind === 'option'
    ? [{ clauseKey: entry.key, choiceKey: choice.key, optionKeys: choice.optionKeys }] : []));
  for (const selected of chooseOptions(options)) {
    const trial: ResponseTrialChoices = { bindings: new Set() };
    yield { trial, prepared: prepareResponse(state, link, rows, catalog, selected, trial) };
  }
}
