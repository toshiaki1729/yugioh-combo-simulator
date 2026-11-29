import { assumeDeckIdentity, applyOperation, applyOperations, checkRemainingMaterials,
  getCandidates, getLayouts,
  type ClauseOutcome, type EffectClause, type InstanceId, type LocatedCard } from '../core';
import { draftProblem, findDraftCardName, stopDraft } from './draftQuestions';
import { checkDeckPresence, checkSearchOrigin } from './draftSearch';
import type { DraftDiagnostic, Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';
import type { ManualFrame } from './manualOperations';
import { previewOperation } from './previewOperation';

type Operations = ClauseOutcome['operations'];
type Authored = { frame: EffectFrame; entry: EffectClause };

function findSearchKonamiId({ state, actor }: ManualFrame, instanceId: InstanceId) {
  const sources = state.identitySources ?? state.cards;
  const original = sources.find(row => row.instanceId === instanceId);
  if (original) return original.identity.kind === 'known' ? original.identity.konamiId : undefined;

  // 再ドローで結果 ID が枠から外れても、各割り当てには元の個体との対応が残る。
  const slot = state.cards.findIndex(row => row.instanceId === instanceId
    && row.location.zone === 'deck');
  const candidates = new Set<InstanceId>();
  const layouts = getLayouts(state, actor);
  for (const layout of layouts) {
    const bound = layout.bindings.findIndex(ids => ids.includes(instanceId));
    const index = bound >= 0 ? bound : slot;
    if (index < 0) return;
    for (const id of layout.domains[index]) candidates.add(id);
  }
  if (!layouts.length && slot >= 0) {
    for (const id of getCandidates(state.cards[slot], actor)) candidates.add(id);
  }
  const names = new Set(sources.filter(row => candidates.has(row.instanceId)).map(({ identity }) =>
    identity.kind === 'known' ? identity.konamiId : undefined));
  if (names.size === 1) return names.values().next().value;
}

function* checkManualInputs(frame: ManualFrame, operation: Operations[number]) {
  if (operation.kind === 'declareName'
    && findDraftCardName(frame.session, operation.konamiId) === undefined) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const cards: LocatedCard[] = 'card' in operation ? [operation.card] : [];
  if (operation.kind === 'summon') cards.push(...operation.materials.map(row => row.card));
  for (const { instanceId, location } of cards) {
    if (location.zone !== 'deck') continue;
    if (operation.kind === 'move' && operation.reason === 'addToHand') {
      const konamiId = findSearchKonamiId(frame, instanceId);
      if (konamiId === undefined) {
        return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
      }
      yield* checkDeckPresence(frame, konamiId, location.player, instanceId);
      continue;
    }
    const state = frame.state;
    const card = state.identitySources?.find(row => row.instanceId === instanceId)
      ?? state.cards.find(row => row.instanceId === instanceId && row.location.zone === 'deck');
    if (!card) continue;
    yield* checkSearchOrigin(frame, { instanceId, location, identity: card.identity });
  }
}

/** 手動の操作列を発動前から検証し、手の末尾だけで判定する未完の移動は編集用に残す。 */
function* appendDescribed(frame: ManualFrame, operation: Operations[number]):
  Walk<DraftDiagnostic | undefined> {
  const { step, actor, phase, activationPoint: activation } = frame;
  const context = { nodeId: step.id, phase, actor, catalog: frame.session.catalog, activation };
  let initial = step.state;
  for (const premise of frame.identityPremises) {
    const assumed = assumeDeckIdentity(initial, premise, context.catalog);
    if (!assumed) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
    initial = assumed;
  }
  const result = applyOperations(initial, [...frame.operations, operation], context);
  if (result.ok) {
    frame.state = result.value;
    frame.operations.push(operation);
    return;
  }
  const issue = { ...result.diagnostic, status: result.status };
  if (issue.code !== 'material-host-left') return yield* stopDraft(issue);
  // 末尾の検査まで進んだ操作は、移動後の所在を次の操作の候補に使える。
  const state = { ...frame.state, players: { ...frame.state.players } };
  const pending = state.chain?.links.filter(row => row.status !== 'resolved').at(-1)?.link;
  const failure = applyOperation(state, operation, context.catalog, activation?.link ?? pending,
    context, step.state.cards);
  if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  frame.state = state;
  frame.operations.push(operation);
  return issue;
}

/** 手動の操作を外すと、その操作で発生した登場時の節も一緒に戻す。 */
export function startManualPreview(frame: ManualFrame, authored?: Authored) {
  const operations: Operations[number][] = [];
  const clause = authored?.frame.clause;
  let incomplete: DraftDiagnostic | undefined;
  function checkpoint() {
    return { state: frame.state, selected: [...frame.selectedInstances],
      premiseCount: frame.identityPremises.length, incomplete,
      count: frame.operations.length, length: operations.length,
      own: clause?.operations.length ?? 0, after: clause?.after.length ?? 0,
      before: clause?.before.length ?? 0 };
  }
  const history = [checkpoint()];
  function restore(index: number) {
    const saved = history[index];
    history.splice(index + 1);
    frame.state = saved.state;
    frame.selectedInstances.clear();
    saved.selected.forEach(id => frame.selectedInstances.add(id));
    frame.identityPremises.length = saved.premiseCount;
    incomplete = saved.incomplete;
    operations.length = saved.length;
    frame.operations.length = saved.count;
    if (clause) {
      clause.operations.length = saved.own;
      clause.after.length = saved.after;
      clause.before.length = saved.before;
    }
  }
  function* append(added: Operations): Walk<void> {
    for (const operation of added) {
      yield* checkManualInputs(frame, operation);
      if (authored) {
        // 登場時の選択やスキップを含む手全体は、節をそろえた後に applyNode で照合する。
        yield* previewOperation(authored.frame, operation, authored.entry);
        const issue = checkRemainingMaterials(frame.state, ['operations'], frame.step.id);
        incomplete = issue && { ...issue.diagnostic, status: issue.status };
      } else incomplete = yield* appendDescribed(frame, operation);
    }
    operations.push(...added);
    history.push(checkpoint());
  }
  return { operations, append, get incomplete() { return incomplete; },
    remove: () => restore(history.length - 2), reset: () => restore(0) };
}
