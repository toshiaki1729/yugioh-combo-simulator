import type { Catalog } from '../catalog/definitions';
import type { NodeId, Player } from '../identifiers';
import { applyLinkNegation, checkDisposalOperation, findPendingDisposal }
  from './negatedCardActivation';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome, type LifecyclePoint }
  from '../history/history';
import { advanceLifecycle } from '../history/advanceLifecycle';
import { checkDeclarationSpelling } from '../history/declarationRules';
import { failNode } from '../history/historyMessages';
import { checkDescribedSource } from '../manual/playerDescribed';
import { expireRestriction, startRestriction } from './restrictions';
import type { ChainLink } from '../history/chain';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import type { GameState } from '../state/gameState';
import { isField, matchesOccurrence } from '../state/locations';
import { checkOpeningReservations, checkReservedCost } from './moveRules';
import { applyReveal } from './deckObservations';
import { applyShuffle } from './applyShuffle';
import { applyBanishTop, applyDraw } from './takeDeckTop';
import { applyWithFieldEntries, checkFieldEntries, judgeFieldEntries, type FieldEntryContext }
  from './fieldEntry';
import { applySummon } from './applySummon';
import { failOperation, type OperationFailure } from './operationMessages';
import type { RecordedOperation } from './operations';
import { checkMaterialHost, hasMaterialHost, relocateCard } from './relocateCard';
import { observeOrdinarySet } from './setKnowledge';

type OperationFrame = Omit<OperationContext, 'catalog'> & {
  grantsSetTurnActivation?: boolean; confirmedViewer?: Player };

type Operation<K extends RecordedOperation['kind']> = Extract<RecordedOperation, { kind: K }>;

/** 節の位置を渡すと、その節の操作番号まで診断に残す。 */
export interface OperationContext {
  catalog: Catalog;
  nodeId: NodeId;
  path?: Diagnostic['path'];
  actor?: Player;
  evaluator?: string;
  phase?: ClauseOutcome['phase'];
  activation?: Extract<LifecyclePoint, { kind: 'activate' }>;
}

/** 成功した操作列の盤面か、最初に失敗した操作の診断。 */
export type OperationResult = OperationFailure |
  { ok: true; value: GameState; judgment?: Judgment };

function applyAttach(state: GameState, operation: Operation<'attach'>, catalog: Catalog,
  actor: Player, evaluator: string) {
  return relocateCard(state, operation.card, { zone: 'material', host: operation.host },
    'material', catalog, { actor, evaluator });
}

function applyDetach(state: GameState, operation: Operation<'detach'>, catalog: Catalog,
  actor: Player, evaluator: string) {
  const { host, material, to } = operation;
  const location = state.cards.find(entry => entry.instanceId === material)?.location;
  if (location?.zone !== 'material' || !matchesOccurrence(location.host, host)) {
    return failOperation('material-not-attached', material, ['host']);
  }
  const failure = checkMaterialHost(state, material, host, catalog, evaluator);
  if (failure) return failure;
  const card = { instanceId: material, location };
  return relocateCard(state, card, to, 'material', catalog, { actor, evaluator });
}

function applyInstanceNegation(state: GameState, operation: Operation<'negateInstance'>,
  _evaluator: string) {
  const { kind, ...negation } = operation;
  const { occurrence, duration } = negation;
  const location = state.cards.find(card => card.instanceId === occurrence.instanceId)?.location;
  if (!location || !isField(location) || location.face !== 'up'
    || location.occurrenceId !== occurrence.occurrenceId) {
    return failOperation('negation-source-missing', occurrence.instanceId, ['occurrence']);
  }
  if (findPendingDisposal(state, { instanceId: occurrence.instanceId, location })) {
    return failOperation('negated-card-disposal', occurrence.instanceId, ['occurrence']);
  }
  const period = duration === 'endOfTurn' ? { turn: state.turn } : {};
  state.negatedEffects = [...state.negatedEffects, { ...negation, ...period }];
}

function applyPayment(state: GameState, operation: Operation<'payLifePoints'>, _evaluator: string) {
  const { player, amount } = operation;
  const payer = state.players[player];
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > payer.lifePoints) {
    const detail = `${amount} / ${payer.lifePoints}`;
    return failOperation('life-point-payment-invalid', detail, ['amount']);
  }
  state.players[player] = { ...payer, lifePoints: payer.lifePoints - amount };
}

function applyDeclaration(state: GameState, operation: Operation<'declareName'>,
  evaluator: string, actor?: Player, phase?: ClauseOutcome['phase']) {
  if (!phase) return failOperation('operation-unsupported', operation.kind);
  const { player, historyKey, konamiId } = operation;
  if (player !== actor) return failOperation('selector-mismatch', String(konamiId));
  const spelling = checkDeclarationSpelling(state, konamiId, evaluator);
  if (spelling) return spelling;
  const declaration = { player, historyKey, konamiId, turn: state.turn };
  state.declarations = [...state.declarations, declaration];
}

function reduceOperation(state: GameState, operation: RecordedOperation, catalog: Catalog,
  link?: ChainLink, context?: OperationFrame, before = state.cards) {
  if (state.players.self.lifePoints === 0 || state.players.opponent.lifePoints === 0) {
    return failOperation('duel-ended', operation.kind);
  }
  const actor = context?.actor ?? link?.actor;
  const evaluator = context?.evaluator ?? CURRENT_EVALUATOR_VERSION;
  const disposal = checkDisposalOperation(state, operation, evaluator, context?.nodeId,
    context?.phase);
  if (disposal) return disposal;
  switch (operation.kind) {
    case 'shuffle': return applyShuffle(state, operation, evaluator);
    case 'draw': return applyDraw(state, operation, catalog, actor, evaluator);
    case 'banishTop': return applyBanishTop(state, operation, catalog, actor, evaluator);
    case 'move': return relocateCard(state, operation.card, operation.to, operation.reason, catalog,
      { ...operation, link, actor: actor ?? state.turnPlayer, evaluator,
        grantsSetTurnActivation: context?.grantsSetTurnActivation,
        confirmedViewer: context?.confirmedViewer })
      ?? observeOrdinarySet(state, operation, catalog, actor ?? state.turnPlayer, evaluator,
        context?.phase);
    case 'summon': return applySummon(state, operation, catalog, evaluator, link, actor);
    case 'attach':
      return applyAttach(state, operation, catalog, actor ?? state.turnPlayer, evaluator);
    case 'detach':
      return applyDetach(state, operation, catalog, actor ?? state.turnPlayer, evaluator);
    case 'reveal': return applyReveal(state, operation, evaluator);
    case 'negateEffect': return applyLinkNegation(state, operation.linkId, 'effectNegated',
      context?.nodeId, evaluator);
    case 'negateActivation': return applyLinkNegation(state, operation.linkId, 'activationNegated',
      context?.nodeId, evaluator);
    case 'negateInstance': return applyInstanceNegation(state, operation, evaluator);
    case 'declareName': return applyDeclaration(state, operation, evaluator, actor, context?.phase);
    case 'applyRestriction':
      if (!actor || !context?.phase) return failOperation('operation-unsupported', operation.kind);
      return startRestriction(state, operation.restriction, actor, context.nodeId, context.phase,
        link?.source, before, evaluator);
    case 'expireRestriction':
      return expireRestriction(state, operation.restrictionId, evaluator, context?.phase, actor);
    case 'payLifePoints': return applyPayment(state, operation, evaluator);
    default: return failOperation('operation-unsupported', operation.kind);
  }
}

/** 操作の間に効き始める永続効果も、その手順の実際の移動に適用する。 */
export function applyOperation(state: GameState, operation: RecordedOperation, catalog: Catalog,
  link?: ChainLink, context?: OperationFrame, before = state.cards,
  checksFieldEntry = true, entries?: FieldEntryContext) {
  const apply = (draft: GameState) => reduceOperation(draft, operation, catalog, link,
    context, before);
  const movesCard = ['summon', 'move', 'attach', 'detach', 'draw', 'banishTop'];
  if (context && checksFieldEntry && movesCard.includes(operation.kind)) {
    return applyWithFieldEntries(state, before, catalog, context.nodeId, apply, entries);
  }
  return apply(state);
}

/** 置換の定義との一致と、継続効果がその場で有効だったかの判定を区別する。 */
export function describeReplacement(operation: Operation<'move'>, nodeId: NodeId,
  path: Diagnostic['path']): Judgment {
  const { status, diagnostic } = failOperation('replacement-not-evaluated',
    operation.card.instanceId);
  return { status, origin: 'recomputed', scope: 'condition',
    finding: { ...diagnostic, nodeId, path },
    evidenceIds: [operation.replacedBy!.evidenceId] };
}

/** 一手の最後まで重ね先がない素材だけを報告する。 */
export function checkRemainingMaterials(state: GameState, path: Diagnostic['path'],
  nodeId: NodeId) {
  const orphan = state.cards.find(card => card.location.zone === 'material'
    && !hasMaterialHost(state, card.location.host));
  if (orphan) {
    const failure = failOperation('material-host-left', orphan.instanceId, path);
    return { ...failure, diagnostic: { ...failure.diagnostic, nodeId } };
  }
}

function getPreviewEffectLink(state: GameState, context: OperationContext, pending?: ChainLink) {
  const { activation, phase } = context;
  if (activation && phase && phase !== 'activation') {
    return failNode('clause-phase-invalid', context.nodeId, ['phase']);
  }
  const link = activation?.link ?? pending;
  if (!link || (!activation && (state.window || (phase && phase !== 'resolution')))) return;
  const lifecycle = activation ?? { kind: 'resolve', chainId: link.chainId, linkId: link.id };
  const node = { id: context.nodeId, actor: context.actor ?? link.actor, lifecycle,
    versions: { evaluator: context.evaluator ?? CURRENT_EVALUATOR_VERSION } };
  // 操作だけを試算した盤面では、リンクを解決済みにしない。
  const result = advanceLifecycle(activation ? state : { ...state }, node, context.catalog);
  if (activation) {
    if (typeof result === 'object') return result;
    if (link.effect.kind === 'playerDescribed') {
      const card = state.cards.find(entry => entry.instanceId === link.source.instanceId);
      return checkDescribedSource(node, link.source, card?.owner, ['lifecycle', 'link', 'source'])
        ?? link;
    }
    return link;
  }
  if (result === 'normal') return link;
}

/** 手順内の全操作を適用できた場合だけ、新しい盤面を返す。 */
export function applyOperations(
  state: GameState, operations: readonly RecordedOperation[], context: OperationContext,
  prepare?: (draft: GameState, index: number) => OperationFailure | undefined,
): OperationResult {
  const draft = { ...state, players: { ...state.players } };
  const operationPath = context.path ?? ['operations'];
  function refuse(issue: OperationFailure, path?: Diagnostic['path']): OperationFailure {
    const diagnostic = nameDiagnosticCard(issue.diagnostic, draft, context.catalog);
    return { ...issue, diagnostic: path ? { ...diagnostic, nodeId: context.nodeId, path }
      : diagnostic };
  }
  const pending = state.chain?.links.filter(entry => entry.status !== 'resolved').at(-1)?.link;
  const effectLink = getPreviewEffectLink(draft, context, pending);
  if (effectLink && 'ok' in effectLink) return refuse(effectLink);
  if (context.activation && !context.phase) context = { ...context, phase: 'activation' };
  const link = context.activation?.link ?? pending;
  const reserved = checkOpeningReservations(draft, operations, effectLink, context.evaluator);
  if (reserved) return refuse(reserved, [...operationPath, ...reserved.diagnostic.path]);
  const entries: FieldEntryContext = { records: [], phase: context.phase,
    evaluator: context.evaluator ?? CURRENT_EVALUATOR_VERSION };
  let judgment;
  for (const [index, operation] of operations.entries()) {
    const failure = prepare?.(draft, index)
      ?? checkReservedCost(draft, operation, effectLink, context.evaluator)
      ?? applyOperation(draft, operation, context.catalog, link, context, state.cards,
        true, entries);
    const path = [...operationPath, index];
    if (failure) return refuse(failure, [...path, ...failure.diagnostic.path]);
    if (operation.kind === 'move' && operation.replacedBy) {
      judgment = describeReplacement(operation, context.nodeId, path);
      judgment.finding = nameDiagnosticCard(judgment.finding, draft, context.catalog);
    }
  }
  const missing = checkFieldEntries(draft, state.cards, context.catalog, entries);
  if (missing) return refuse(missing, operationPath);
  judgment ??= judgeFieldEntries(entries, context.nodeId, context.catalog);
  const orphan = checkRemainingMaterials(draft, operationPath, context.nodeId);
  if (orphan) return refuse(orphan);
  return { ok: true, value: draft, ...(judgment && { judgment }) };
}
