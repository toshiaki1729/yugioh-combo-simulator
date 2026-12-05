import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import { applyOperation } from '../operations/applyOperations';
import type { RecordedOperation } from '../operations/operations';
import type { OperationFailure } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import type { ChainLink, ResponseWindow } from './chain';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome, type ExecutableNode } from './history';
import { buildResponseClauses, type ResponseTrialChoices } from './responseClauses';
import { failResponse, responseMessages } from './responseMessages';
import { couldBeReservedHandCard, listHandDiscardPayments } from './responseSelection';
import { checkPaymentRestrictions, listPaymentIdentityBoards } from './responseKnowledge';
import { applyNode } from './applyNode';
import { getExpectedUsageTransitions } from './usageRules';
import { matchesLocation } from '../state/locations';
import type { LocatedCard } from '../state/cards';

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

type PreparedTrial = { trial: ResponseTrialChoices;
  prepared: OperationFailure | { ok: true; clauses: ClauseOutcome[] } };

function getHandDiscard(operation: RecordedOperation) {
  return operation.kind === 'move' && operation.cause === 'cost' && operation.reason === 'discard'
    && operation.card.location.zone === 'hand' ? operation.card : undefined;
}

function advanceResponseOperations(state: GameState, operations: readonly RecordedOperation[],
  link: ChainLink, catalog: Catalog, lastPaymentToCheck?: RecordedOperation) {
  const next = { ...state, players: { ...state.players } };
  for (const operation of operations) {
    const payment = getHandDiscard(operation);
    if (payment && couldBeReservedHandCard(next, payment, link.actor)) {
      return failResponse('activation-cost-unverified', payment.instanceId);
    }
    if (payment) {
      const restricted = checkPaymentRestrictions(next, link.actor, payment, catalog);
      if (restricted) return restricted;
    }
    if (operation === lastPaymentToCheck) break;
    const issue = applyOperation(next, operation, catalog, link,
      { nodeId: link.committedAt, actor: link.actor, phase: 'activation' });
    if (issue) return issue;
  }
  return { ok: true, value: next } as const;
}

function* prepareResponse(state: GameState, link: ChainLink, rows: readonly EffectClause[],
  catalog: Catalog, options: ClauseOptions, clauses: ClauseOutcome[],
  trial: ResponseTrialChoices): Generator<PreparedTrial> {
  const entry = rows[clauses.length];
  if (!entry) {
    yield { trial, prepared: { ok: true, clauses } };
    return;
  }
  const { whenOption, requiresApplied } = entry;
  const local = options.get(entry.key);
  const earlier = clauses.flatMap(clause => clause.choices);
  const declared = earlier.find(choice => choice.kind === 'option'
    && choice.choiceKey === whenOption?.choiceKey);
  const value = declared?.kind === 'option' ? declared.optionKey
    : whenOption && local?.get(whenOption.choiceKey);
  const inactive = (requiresApplied && !clauses.some(row => row.clauseKey === requiresApplied
    && row.status === 'applied')) || (whenOption && value !== whenOption.optionKey);
  if (!entry.isMandatory || inactive) {
    if (whenOption) trial.bindings.add(whenOption.choiceKey);
    if (!entry.isMandatory && !inactive) trial.bindings.add(entry.key);
    const skipped: ClauseOutcome = { clauseKey: entry.key, phase: 'activation', status: 'skipped',
      code: 'not-selected', reason: responseMessages['clause-not-selected'],
      choices: [], operations: [] };
    yield* prepareResponse(state, link, rows, catalog, options, [...clauses, skipped], trial);
    return;
  }
  trial.entry = entry;
  const payments = listHandDiscardPayments(state, entry, catalog, link);
  if (payments && !payments.ok) {
    yield { trial, prepared: payments };
    return;
  }
  for (const payment of payments?.cards ?? [undefined]) {
    const binding = { entry, bindings: new Set(trial.bindings) };
    for (const row of buildResponseClauses(state, entry, catalog, link, local, earlier, binding,
      payment)) {
      if (!row.ok) yield { trial: binding, prepared: row };
      else yield* continueResponse(row.clause, binding);
    }
  }

  function* continueResponse(clause: ClauseOutcome, binding: ResponseTrialChoices) {
    const next = advanceResponseOperations(state, clause.operations, link, catalog);
    if (!next.ok) yield { trial: binding, prepared: next };
    else yield* prepareResponse(next.value, link, rows, catalog, options, [...clauses, clause],
      binding);
  }
}

/** 発動時の選択肢と手札の支払いを順に試し、確定を試せる節の列を返す。 */
export function* prepareResponses(state: GameState, link: ChainLink, rows: readonly EffectClause[],
  catalog: Catalog) {
  const options = rows.flatMap(entry => entry.choices.flatMap(choice => choice.kind === 'option'
    ? [{ clauseKey: entry.key, choiceKey: choice.key, optionKeys: choice.optionKeys }] : []));
  for (const selected of chooseOptions(options)) {
    yield* prepareResponse(state, link, rows, catalog, selected, [], { bindings: new Set() });
  }
}

function* prepareFixedPayment(boards: GameState[], link: ChainLink, rows: readonly EffectClause[],
  catalog: Catalog, clauseKey: string, card: LocatedCard) {
  const tried = new Set<string>();
  for (const board of boards) {
    for (const { prepared } of prepareResponses(board, link, rows, catalog)) {
      if (!prepared.ok) continue;
      const row = prepared.clauses.find(clause => clause.clauseKey === clauseKey);
      const paid = row?.operations.some(op => op.kind === 'move'
        && op.card.instanceId === card.instanceId
        && matchesLocation(op.card.location, card.location));
      if (!paid) continue;
      const key = JSON.stringify(prepared.clauses);
      if (tried.has(key)) continue;
      tried.add(key);
      yield { clauses: prepared.clauses, boards };
    }
  }
}

/** 選ぶ側が指定できる支払いを固定し、どのカード名でも照合する同じ発動記録を作る。 */
export function* preparePaymentTrials(state: GameState, link: ChainLink,
  rows: readonly EffectClause[], catalog: Catalog) {
  for (const entry of rows) {
    if (!entry.isMandatory) continue;
    const payments = listHandDiscardPayments(state, entry, catalog, link);
    if (!payments?.ok) continue;
    for (const card of payments.cards) {
      const boards = [...listPaymentIdentityBoards(state, link.actor, [card])];
      if (boards.length < 2) continue;
      yield* prepareFixedPayment(boards, link, rows, catalog, entry.key, card);
    }
  }
}

/** 同じ発動記録を、選ぶ側から見て成り立つ盤面と記録した盤面で照合する。 */
export function tryResponse(state: GameState, window: ResponseWindow, link: ChainLink,
  definition: EffectDefinition, catalog: Catalog, clauses: ClauseOutcome[],
  knowledge: readonly GameState[]) {
  const id = link.committedAt;
  const opens = { kind: 'link', id: `window:${id.slice('node:'.length)}`,
    chainId: link.chainId, linkId: link.id } as const;
  const lifecycle = { kind: 'activate', opens, respondsTo: window, link } as const;
  const actor = link.actor;
  const node: ExecutableNode = { id, parentId: state.history?.at(-1)?.nodeId ?? null,
    actor, lifecycle, phase: state.phase, memo: [], processing: { mode: 'automatic' }, clauses,
    premises: [], versions: { evaluator: CURRENT_EVALUATOR_VERSION, rules: '1',
      definitions: [link.effect] }, usageTransitions: [] };
  const transitions = definition.usage.map(policy => getExpectedUsageTransitions(state, node,
    definition, policy, true, link.source, link));
  if (transitions.some(result => !result)) return failResponse('activation-cost-unverified');
  node.usageTransitions = transitions.flatMap(row => row ?? []);
  const operations = clauses.flatMap(row => row.operations);
  const lastPayment = operations.filter(getHandDiscard).at(-1);
  for (const board of knowledge) {
    const issue = checkBoard(board);
    if (issue) return issue;
  }
  const recorded = checkBoard(state);
  if (recorded) return knowledge.length
    ? failResponse('recorded-activation-unverified', link.source.instanceId) : recorded;
  return { ok: true, clauses } as const;

  function checkBoard(board: GameState): OperationFailure | undefined {
    if (lastPayment) {
      const checked = advanceResponseOperations(board, operations, link, catalog, lastPayment);
      if (!checked.ok) return checked;
    }
    const result = applyNode(board, node, catalog);
    if (!result.ok) return result;
    if (!result.judgment) return failResponse('activation-cost-unverified');
    if (result.judgment.status !== '合法') return { ok: false, status: result.judgment.status,
      diagnostic: result.judgment.finding };
  }
}
