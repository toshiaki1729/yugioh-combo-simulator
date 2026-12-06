import type { InstanceId } from '../identifiers';
import type { Diagnostic, JudgmentStatus } from '../judgment/judgment';
import { validateResolutionOperations } from '../operations/applyOperations';
import { listAttachedMaterials, releaseAttachedMaterials } from '../operations/attachedMaterials';
import type { RecordedOperation } from '../operations/operations';
import { getRecordedDeckTop } from '../operations/recordedDeckOperations';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { hasRecordedInstance } from '../state/introduceCard';
import { resolveRecordedReference } from '../state/recordedCards';
import { isField } from '../state/locations';
import { bindRecordedSlot, checkRecordedSelection, confirmRecordedSelections,
  refuseUnresolvedReference } from '../state/recordedSelection';
import { checkDeckTopProcess, type ProcessContext, type ResolvedProcess }
  from './activationProcessFacts';
import type { Verdict } from './evaluateConditions';
import { buildFieldSpellPlacement } from '../operations/fieldSpellReplacement';
import { isEvaluatorAtLeast } from './history';

/** 操作が返した判定から、成立を確認できなかった理由を引き継ぐ。 */
export function trialFailure(issue: { status: JudgmentStatus; diagnostic: Diagnostic }): Verdict {
  if (issue.status === '情報不足') return { kind: 'undecidable', cause: 'fact',
    finding: issue.diagnostic };
  if (issue.status === '自動判定未対応' || issue.diagnostic.code === 'field-entry-missing') {
    return { kind: 'undecidable', cause: 'unsupported', reason: issue.diagnostic.reason };
  }
  return { kind: 'disproved' };
}

/** 重ね先が場を離れるときに必要なルールによる移動を調べる。 */
export function releasedMaterials(state: GameState, operation: RecordedOperation) {
  if (operation.kind === 'summon' && operation.method !== 'xyz') {
    return listAttachedMaterials(state, operation.materials.map(row => row.card.instanceId));
  }
  if ((operation.kind === 'attach' || (operation.kind === 'move' && !isField(operation.to)))
    && isField(operation.card.location)) {
    return listAttachedMaterials(state, [operation.card.instanceId]);
  }
  return [];
}

/** 手札とデッキの代表は所在を証明してから、試算用の盤面に結び付ける。 */
export function prepareOperand(context: ProcessContext, card: LocatedCard) {
  const { state, catalog, evaluator } = context;
  const { location, instanceId } = card;
  if (location.zone === 'deck' || location.zone === 'hand') {
    const failure = checkRecordedSelection(state, card, catalog, [], evaluator);
    if (failure) return failure;
  } else {
    const ref = resolveRecordedReference(state, instanceId);
    if (ref.kind === 'unknown' || ref.slots.length > 1) {
      return refuseUnresolvedReference(state, instanceId);
    }
  }
  const scratch = { ...state, players: { ...state.players } };
  const issue = bindRecordedSlot(scratch, card);
  if (issue) return issue;
  const bound = scratch.cards.find(row => row.instanceId === instanceId);
  return bound && { ok: true as const, value: scratch, card: bound };
}

/** 解決時のリンクと節の情報を保ち、実際の操作と同じ経路で候補を試す。 */
export function applyWitness(context: ProcessContext, operation: RecordedOperation,
  vacating?: InstanceId, grantsSetTurnActivation?: boolean) {
  const { state, catalog, link, evaluator } = context;
  if (operation.kind === 'summon' && operation.materials.length) {
    const cards = [operation.card, ...operation.materials.map(row => row.card)];
    const origins = cards.map(({ location }) => location.zone === 'hand' || location.zone === 'deck'
      ? { zone: location.zone, player: location.player } as const : null);
    const bindings = confirmRecordedSelections(state, origins, cards.map(row => row.instanceId),
      catalog, evaluator);
    if (!bindings.ok) return bindings;
  }
  const cleanup = releaseAttachedMaterials(releasedMaterials(state, operation));
  const movements = isEvaluatorAtLeast(evaluator, '7') && operation.kind === 'move'
    && operation.reason === 'place' && operation.cause === 'effect'
    ? buildFieldSpellPlacement(state, operation) : [operation];
  return validateResolutionOperations(state, [...cleanup, ...movements], { catalog,
    nodeId: link.committedAt,
    actor: link.actor, evaluator, phase: 'resolution', link, vacating, grantsSetTurnActivation });
}

/** 最後の操作で場に出たカードの未確認の永続効果は、その操作の可否を変えない。 */
export function getWitnessFailure(trial: ReturnType<typeof applyWitness>,
  hasFollowingProcess: boolean) {
  if (!trial.ok) return trial;
  const { judgment } = trial;
  if (!judgment || judgment.status === '合法') return;
  if (!hasFollowingProcess && judgment.finding.code === 'field-entry-unsupported') return;
  return { ...judgment, diagnostic: judgment.finding };
}

/** 先頭のカードの名前を仮定せず、必要枚数の操作を順に確認する。 */
export function applyDeckTopWitness(context: ProcessContext,
  action: Extract<ResolvedProcess, { kind: 'deckTop' }>['action']) {
  const bound = checkDeckTopProcess(context, action);
  if (bound.kind !== 'satisfied') return bound;
  const { state, link } = context;
  const other = link.actor === 'self' ? 'opponent' : 'self';
  const player = action.kind === 'draw' && action.recipient === 'other' ? other : link.actor;
  let scratch = state;
  for (let index = 0; index < action.count; index++) {
    const cards = getRecordedDeckTop(scratch, player).map(slot => scratch.cards[slot].instanceId);
    let resultId: InstanceId = `instance:trial:${link.committedAt}:${index}`;
    while (hasRecordedInstance(scratch, resultId)) resultId = `${resultId}:`;
    const results = [{ kind: 'unknown' as const, resultId, candidates: cards }];
    const trial = applyWitness({ ...context, state: scratch }, action.kind === 'draw'
      ? { kind: 'draw', player, results }
      : { kind: 'banishTop', player, face: action.face ?? 'up', results });
    if (!trial.ok) return trialFailure(trial);
    if (trial.judgment && trial.judgment.status !== '合法') {
      return trialFailure({ ...trial.judgment, diagnostic: trial.judgment.finding });
    }
    scratch = trial.value;
  }
  return scratch;
}
