import { getPreviewEffectLink } from './previewEffectLink';
import type { Catalog, ClauseAction, EffectReference } from '../catalog/definitions';
import { operationBoundaryObserver, recordedUseObserver, type ObservedReferenceState }
  from '../state/recordedReferenceUses';
import type { InstanceId, NodeId, Player } from '../identifiers';
import { applyInstanceNegation, applyLinkNegation, checkDisposalOperation }
  from './negatedCardActivation';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome, type LifecyclePoint }
  from '../history/history';
import { checkDeclarationSpelling } from '../history/declarationRules';
import { getActivationSource } from '../history/responseBinding';
import { expireRestriction, startRestriction } from './restrictions';
import type { ChainLink } from '../history/chain';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import type { GameState } from '../state/gameState';
import { matchesOccurrence } from '../state/locations';
import { resolveOperationCard } from '../state/recordedSelection';
import { checkOpeningReservations, checkReservedCost } from './moveRules';
import { applyReveal } from './deckObservations';
import { applyShuffle } from './applyShuffle';
import { applyBanishTop, applyDraw } from './takeDeckTop';
import { applyWithFieldEntries, checkFieldEntries, installFieldEntryRestrictions,
  judgeFieldEntries, type FieldEntryContext } from './fieldEntry';
import { findEffectDefinition } from './effectPlacement';
import { applyPayment } from './applyPayment';
import { applySummon } from './applySummon';
import type { SummonAuthority } from './summonPolicy';
import { failOperation, type OperationFailure } from './operationMessages';
import type { RecordedOperation } from './operations';
import { checkMaterialHost, hasMaterialHost, relocateCard } from './relocateCard';
import { observeOrdinarySet } from './setKnowledge';

type OperationFrame = Omit<OperationContext, 'catalog'> & {
  vacating?: InstanceId; grantsSetTurnActivation?: boolean; confirmedViewer?: Player };
type Operation<K extends RecordedOperation['kind']> = Extract<RecordedOperation, { kind: K }>;

/** 下書き・発動時の確認・確定で、同じ節から操作の許可を取り出す。 */
export function getOperationAuthority(effect?: EffectReference, action?: ClauseAction) {
  return {
    summonEffect: effect,
    summonAction: action?.kind === 'summon' ? action : undefined,
    grantsSetTurnActivation: action?.kind === 'move' && action.reason === 'place'
      && action.cause === 'effect' && action.grantsSetTurnActivation,
  };
}

/** 節の位置を渡すと、その節の操作番号まで診断に残す。 */
export interface OperationContext extends SummonAuthority {
  catalog: Catalog;
  isPlayerDescribed?: boolean;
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
  const { material, to } = operation;
  const resolved = resolveOperationCard(state, material, evaluator, ['material']);
  if (!resolved.ok) return resolved;
  const parent = resolveOperationCard(state, operation.host.instanceId, evaluator, ['host']);
  if (!parent.ok) return parent;
  const card = resolved.card;
  const location = card?.location;
  const host = { ...operation.host,
    instanceId: parent.card?.instanceId ?? operation.host.instanceId };
  const invalid = () => failOperation('material-not-attached', material, ['host']);
  if (!card || location?.zone !== 'material') return invalid();
  const attached = resolveOperationCard(state, location.host.instanceId, evaluator, ['host']);
  if (!attached.ok) return attached;
  const recorded = { ...location.host, instanceId: attached.card?.instanceId
    ?? location.host.instanceId };
  if (!matchesOccurrence(recorded, host)) {
    return invalid();
  }
  const checked = checkMaterialHost(state, card.instanceId, host, catalog, evaluator);
  if (!checked.ok) return checked;
  return relocateCard(state, card, to, 'material', catalog, { actor, evaluator });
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
    case 'draw': return applyDraw(state, operation, catalog, actor, evaluator, context?.nodeId,
      context?.path);
    case 'banishTop':
      return applyBanishTop(state, operation, catalog, actor, evaluator, context?.nodeId,
        context?.path);
    case 'move': return relocateCard(state, operation.card, operation.to, operation.reason, catalog,
      { ...operation, link, actor: actor ?? state.turnPlayer, evaluator,
        vacating: context?.vacating, grantsSetTurnActivation: context?.grantsSetTurnActivation,
        confirmedViewer: context?.confirmedViewer })
      ?? observeOrdinarySet(state, operation, catalog, actor ?? state.turnPlayer, evaluator,
        context?.phase);
    case 'summon': return applySummon(state, operation, catalog, evaluator, link, actor,
      context?.vacating, context?.phase, context);
    case 'attach':
      return applyAttach(state, operation, catalog, actor ?? state.turnPlayer, evaluator);
    case 'detach':
      return applyDetach(state, operation, catalog, actor ?? state.turnPlayer, evaluator);
    case 'reveal': return applyReveal(state, operation, evaluator, catalog);
    case 'negateEffect': return applyLinkNegation(state, operation.linkId, 'effectNegated',
      context?.nodeId, evaluator);
    case 'negateActivation': return applyLinkNegation(state, operation.linkId, 'activationNegated',
      context?.nodeId, evaluator);
    case 'negateInstance': return applyInstanceNegation(state, operation, evaluator,
      getActivationSource(state, link), context?.nodeId);
    case 'declareName': return applyDeclaration(state, operation, evaluator, actor, context?.phase);
    case 'applyRestriction':
      if (!actor || !context?.phase) return failOperation('operation-unsupported', operation.kind);
      return startRestriction(state, operation.restriction, actor, context.nodeId, context.phase,
        link?.source, before, evaluator);
    case 'expireRestriction':
      return expireRestriction(state, operation.restrictionId, evaluator, context?.phase, actor);
    case 'payLifePoints': {
      const hasContract = context?.phase === 'activation' && link
        && findEffectDefinition(catalog, link.effect)?.activationContract;
      return applyPayment(state, operation, evaluator, !!hasContract);
    }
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
  nodeId: NodeId, evaluator: string) {
  const orphan = state.cards.find(card => card.location.zone === 'material'
    && !hasMaterialHost(state, card.location.host, evaluator));
  if (orphan) {
    const failure = failOperation('material-host-left', orphan.instanceId, path);
    return { ...failure, diagnostic: { ...failure.diagnostic, nodeId } };
  }
}

/** 手順内の全操作を適用できた場合だけ、新しい盤面を返す。 */
export function applyOperations(
  state: GameState, operations: readonly RecordedOperation[], context: OperationContext,
  prepare?: (draft: GameState, index: number) => OperationFailure | undefined,
): OperationResult {
  return applyBatch(state, operations, context, prepare);
}

/** 指定したリンクの解決操作だけを、訂正中の参照履歴にも影響しない盤面で試す。 */
export function validateResolutionOperations(state: GameState,
  operations: readonly RecordedOperation[],
  context: OperationContext & { link: ChainLink; phase: 'resolution'; evaluator: string;
    vacating?: InstanceId; grantsSetTurnActivation?: boolean }) {
  const { [operationBoundaryObserver]: _boundary, [recordedUseObserver]: _observe, ...scratch } =
    state as ObservedReferenceState;
  return applyBatch(scratch, operations, context, undefined, context.link);
}

function applyBatch(state: GameState, operations: readonly RecordedOperation[],
  context: OperationContext, prepare?: (draft: GameState, index: number) =>
    OperationFailure | undefined, resolutionLink?: ChainLink): OperationResult {
  const draft = { ...state, players: { ...state.players } };
  const operationPath = context.path ?? ['operations'];
  function refuse(issue: OperationFailure, path?: Diagnostic['path']): OperationFailure {
    const diagnostic = nameDiagnosticCard(issue.diagnostic, draft, context.catalog);
    return { ...issue, diagnostic: path ? { ...diagnostic, nodeId: context.nodeId, path }
      : diagnostic };
  }
  const pending = state.chain?.links.filter(entry => entry.status !== 'resolved').at(-1)?.link;
  const effectLink = resolutionLink ?? getPreviewEffectLink(draft, context, pending);
  if (effectLink && 'ok' in effectLink) return refuse(effectLink);
  if (context.activation && !context.phase) context = { ...context, phase: 'activation' };
  const link = resolutionLink ?? context.activation?.link ?? pending;
  const reserved = checkOpeningReservations(draft, operations, effectLink, context.evaluator);
  if (reserved) return refuse(reserved, [...operationPath, ...reserved.diagnostic.path]);
  const { phase, isPlayerDescribed, evaluator = CURRENT_EVALUATOR_VERSION } = context;
  const entries: FieldEntryContext = { records: [], phase, isPlayerDescribed, evaluator };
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
  if (resolutionLink) installFieldEntryRestrictions(draft, state.cards, context.catalog,
    context.nodeId, entries);
  const missing = checkFieldEntries(draft, state.cards, context.catalog, entries);
  if (missing) return refuse(missing, operationPath);
  judgment ??= judgeFieldEntries(entries, context.nodeId, context.catalog);
  const orphan = checkRemainingMaterials(draft, operationPath, context.nodeId, entries.evaluator);
  if (orphan) return refuse(orphan);
  return { ok: true, value: draft, ...(judgment && { judgment }) };
}
