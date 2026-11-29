import type { Catalog, ChoiceDefinition, ClauseAction, EffectClause } from '../catalog/definitions';
import type { InstanceId } from '../identifiers';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { applyOperation } from '../operations/applyOperations';
import { buildActivationPlacement } from '../operations/fieldSpellReplacement';
import type { ClauseOutcome } from './history';
import type { ChainLink, RecordedChoice } from './chain';
import { checkSelectedCard } from './selectedCard';
import { findHiddenZone } from './evaluateConditions';
import { getActivationSource, getRespondedLink } from './responseBinding';
import { createFieldOccurrenceId, isField, SPELL_TRAP_ZONE_COUNT } from '../state/locations';
import { responseMessages } from './responseMessages';
import type { OperationFailure } from '../operations/operationMessages';

type QueryCode = 'activation-cost-unverified' | 'activation-target-missing'
  | 'activation-target-unknown' | 'activation-slot-missing';

/** 試算が止まった節と、それまでに選んだ内容を診断に残す。 */
export interface ResponseTrialChoices {
  bindings: Set<string>;
  entry?: EffectClause;
}

/** 応答の試算で不足した情報と、確かめた不成立を区別する。 */
export function failResponse(code: QueryCode, detail?: string): OperationFailure {
  const unknown = code === 'activation-cost-unverified' || code === 'activation-target-unknown';
  return { ok: false, status: unknown ? '情報不足' : '条件を満たさない',
    diagnostic: { code, path: ['clauses'], detail, reason: responseMessages[code] } };
}

function selectCards(state: GameState, choice: Extract<ChoiceDefinition, { minimum: number }>,
  catalog: Catalog, link: ChainLink, requiresSource: boolean) {
  const trigger = getActivationSource(state, getRespondedLink(state, link)) ?? null;
  const selected: InstanceId[] = [];
  const possible: OperationFailure[] = [];
  for (const card of state.cards) {
    if (requiresSource && card.instanceId !== link.source.instanceId) continue;
    const issue = checkSelectedCard(state, choice.selector, card.instanceId, catalog, link.actor,
      link.source, undefined, undefined, trigger);
    if (!issue) selected.push(card.instanceId);
    else if (issue.status === '情報不足') possible.push(issue);
  }
  const hidden = !requiresSource && !choice.selector.relation
    && findHiddenZone(state, choice.selector, link.actor);
  const prefersSource = requiresSource && selected.length > 0 && choice.maximum > 0;
  const count = prefersSource ? Math.max(1, choice.minimum) : choice.minimum;
  if (selected.length >= count) {
    return { ok: true, choice: { kind: choice.kind, choiceKey: choice.key,
      cards: selected.slice(0, count) } } as const;
  }
  if (selected.length + possible.length >= count) return possible[0];
  return failResponse(hidden ? 'activation-target-unknown' : 'activation-target-missing');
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

function buildMove(state: GameState, action: Extract<ClauseAction, { kind: 'move' }>,
  link: ChainLink, selected: RecordedChoice | undefined) {
  if (action.selector.relation && action.selector.relation !== 'effectSource') {
    return failResponse('activation-cost-unverified');
  }
  const ids = selected && 'cards' in selected ? selected.cards : [link.source.instanceId];
  const operations: ClauseOutcome['operations'][number][] = [];
  for (const id of ids) {
    const card = state.cards.find(candidate => candidate.instanceId === id);
    if (!card) return failResponse('activation-cost-unverified');
    const subject = { instanceId: id, location: card.location };
    let to;
    if (action.to === 'graveyard') {
      if (!card.owner) return failResponse('activation-cost-unverified');
      to = { zone: action.to, player: card.owner };
    } else if ((action.to === 'monster' || action.to === 'extraMonster')
      && card.location.zone === action.to && action.destinationFace === 'up'
      && action.reason === 'place' && action.cause === 'cost') {
      to = { ...card.location, face: 'up' } as const;
    } else if (action.to === 'spellTrap' || action.to === 'fieldSpell') {
      if (ids.length > 1 || action.destinationSide === 'other') {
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
      const requiresSource = entry.action.kind === 'move'
        && entry.action.selector.relation === 'effectSource'
        && (!entry.subjectChoice || entry.subjectChoice === choice.key);
      const selected = selectCards(state, choice, catalog, link, requiresSource);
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
    const result = buildMove(state, action, link, selected);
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
