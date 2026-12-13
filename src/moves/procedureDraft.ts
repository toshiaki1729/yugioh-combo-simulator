import { walkClauses } from './clauseDraft';
import { pinEffect, type EffectFrame } from './effectCandidates';
import { buildDefinitionUsage, passWindow, recordDefinedStep } from './recordEffect';
import { startActionRecording, type RouteSession } from './routeSession';
import { moveMessages, refuseMove } from './moveMessages';
import { applyOperation, checkReservedInstance, type EffectDefinition, type FieldSlot }
  from '../core';
import { prepareBareProcedure, type BareProcedure } from './bareProcedures';
import { appendFieldEntries, walkFieldEntries } from './fieldEntryDraft';
import { getTributeCount, listProcedureCards, listProcedureMaterials, listProcedurePositions,
  listProcedureSlots, matchesProcedureSource, type ProcedureKind } from './procedureChoices';
import { cardCandidate, createDraftFrame, draftProblem, pick, pickOperand, stopDraft }
  from './draftQuestions';
import type { DraftCompletion, DraftFrame, Walk } from './draftTypes';

/** 共有枠も含めて、ゾーンと枠の両方を回答で識別する。 */
export function slotCandidate(slot: FieldSlot) {
  return { id: [slot.zone, 'player' in slot && slot.player, 'slot' in slot && slot.slot].join('/'),
    slot };
}

function* walkAuthoredProcedure(frame: DraftFrame, procedures: readonly EffectDefinition[],
  card: ReturnType<typeof cardCandidate>,
  method: Exclude<ProcedureKind, 'spellTrapSet'> | 'special'): Walk<DraftCompletion> {
  const rows = procedures.map(definition => {
    const effect = pinEffect(definition);
    return { id: JSON.stringify(effect), definition, effect, label: card.label,
      effectLabel: effect.printedLabel ?? undefined };
  });
  const { definition: effect } = yield* pickOperand(frame, 'effect', rows);
  const recording = startActionRecording(frame.session, true);
  yield* passWindow(frame, recording);
  const step = recording.nextStep();
  const source = card.card;
  const effectFrame: EffectFrame = Object.assign(frame, { actor: 'self' as const, source,
    effect, step, procedure: method, phase: 'procedure' as const, activation: [],
    choices: [], preceding: [] });
  const clauses = yield* walkClauses(effectFrame);
  const summonMethod = method === 'monsterSet' ? 'normal' : method;
  const summoned = clauses.some(clause => clause.operations.some(operation =>
    operation.kind === 'summon' && operation.card.instanceId === source.instanceId
    && (operation.method === summonMethod || operation.treatedAs === summonMethod)));
  const lifecycle = { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: step.nextId('window') } } as const;
  const summary = method === 'normal' || method === 'monsterSet' ? moveMessages[method](card.label)
    : moveMessages.authoredSummon[method](card.label);
  yield* recordDefinedStep(effectFrame, recording, lifecycle, clauses, summary);
  if (!summoned) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  const session = recording.finish();
  return { kind: 'procedure', session, nodes: session.nodes.slice(frame.session.nodes.length) };
}

/** 特殊召喚の手順を持つ個体について、その定義のコスト・選択・召喚を一操作で記録する。 */
export function* walkSpecialProcedure(frame: DraftFrame): Walk<DraftCompletion> {
  const { catalog } = frame.session;
  const candidates = frame.state.cards.flatMap(card => {
    if (card.identity.kind !== 'known' || !('player' in card.location)
      || card.location.player !== 'self') return [];
    const { konamiId } = card.identity;
    const effects = catalog.cards.find(row => row.konamiId === konamiId)?.effects ?? [];
    const procedures = effects.filter(effect => effect.domain === 'procedure'
      && effect.timing.opportunity === 'procedure' && effect.clauses.some(entry =>
        entry.phase === 'procedure' && entry.capability === 'supported'
        && entry.action.kind === 'summon' && entry.action.method === 'special'
        && entry.action.selector.zones.includes(card.location.zone)));
    if (!procedures.length) return [];
    const issue = checkReservedInstance(frame.state, card.instanceId, [], 'reserved-hand-choice');
    return [{ ...cardCandidate(frame, card), procedures, diagnostic: issue?.diagnostic }];
  });
  frame.legend = { legendText: moveMessages.specialProcedureSource };
  const [chosen] = yield* pick(frame, 'source', candidates);
  frame.legend = { source: chosen.card };
  return yield* walkAuthoredProcedure(frame, chosen.procedures, chosen, 'special');
}

/** 既存の手順ビルダーに、指定された個体・素材・枠・表示形式をそのまま渡す。 */
export function* walkProcedure(frame: DraftFrame, kind: ProcedureKind): Walk<DraftCompletion> {
  const { session } = frame;
  frame.legend = { action: kind };
  const cards = listProcedureCards(session, kind);
  const candidates = cards.map(card => cardCandidate(frame, card));
  const reserved = session.state.cards.flatMap(card => {
    if (card.location.zone !== 'hand' || !matchesProcedureSource(session, kind, card)) return [];
    const issue = checkReservedInstance(session.state, card.instanceId, [], 'reserved-hand-choice');
    return issue ? [{ ...cardCandidate(frame, card), diagnostic: issue.diagnostic }] : [];
  });
  const [selected] = yield* pick(frame, 'source', [...candidates, ...reserved]);
  const card = cards.find(entry => entry.instanceId === selected.id)!;
  frame.legend.source = selected.card;
  const identity = card.identity;
  if (identity.kind === 'known' && kind !== 'spellTrapSet') {
    const definition = session.catalog.cards.find(row => row.konamiId === identity.konamiId);
    const method = kind === 'monsterSet' ? 'normal' : kind;
    const procedures = definition?.effects.filter(effect => effect.domain === 'procedure'
      && effect.timing.opportunity === 'procedure' && effect.clauses.some(entry =>
        entry.phase === 'procedure' && (entry.capability === 'unsupported'
          || (entry.action.kind === 'summon' && (entry.action.method === method
            || entry.action.treatedAs === method))))) ?? [];
    if (procedures.length) return yield* walkAuthoredProcedure(frame, procedures, selected, kind);
  }
  const isNormal = kind === 'normal' || kind === 'monsterSet';
  const count = isNormal ? getTributeCount(session, card) : undefined;
  const available = listProcedureMaterials(session).map(row => cardCandidate(frame, row));
  const minimum = isNormal ? count ?? 0 : 1;
  const materials = kind === 'spellTrapSet' || count === 0 ? []
    : (yield* pick(frame, 'materials', available, minimum, count ?? available.length))
      .map(row => row.id);
  const slots = listProcedureSlots(session, kind, card, materials);
  const { slot: destination } = yield* pickOperand(frame, 'slot', slots.map(slotCandidate));
  const forms = listProcedurePositions(kind).map(row => ({ ...row, id: row.position }));
  const { position } = yield* pickOperand(frame, 'position', forms);
  let answer: BareProcedure;
  if (kind === 'spellTrapSet' && (destination.zone === 'spellTrap'
    || destination.zone === 'fieldSpell')) {
    answer = { kind, card: selected.id, destination };
  } else if (isNormal && destination.zone === 'monster') {
    answer = { kind, card: selected.id, destination, materials };
  } else if ((kind === 'synchro' || kind === 'xyz' || kind === 'link')
    && (destination.zone === 'monster' || destination.zone === 'extraMonster')
    && position !== 'spellTrap') {
    answer = { kind, card: selected.id, destination, materials, position };
  } else return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  const result = yield* recordBareDraft(frame, answer, true);
  if (!result.ok) return yield* stopDraft({ ...result.diagnostic, status: result.status });
  const nodes = result.value.nodes.slice(session.nodes.length);
  return { kind: 'procedure', session: result.value, nodes };
}

function* recordBareDraft(frame: DraftFrame, answer: BareProcedure, isPreparingOrder: boolean) {
  const prepared = prepareBareProcedure(frame.session, answer);
  if (!prepared.ok) return yield* stopDraft(prepared.diagnostic);
  if (frame.state.pendingTriggers.length) {
    return yield* stopDraft(refuseMove('trigger-pending', ['pendingTriggers']).diagnostic);
  }
  const recording = startActionRecording(frame.session, isPreparingOrder);
  if (frame.state.window?.kind !== 'link') yield* passWindow(frame, recording);
  const step = recording.nextStep();
  const fields = prepared.value(step);
  const clauses = [...fields.clauses ?? []];
  const scope = Object.assign(frame, { actor: 'self' as const, phase: 'procedure' as const, step });
  const context = { nodeId: step.id, actor: scope.actor, phase: scope.phase };
  for (const op of clauses.flatMap(row => row.operations)) {
    const before = frame.state.cards;
    const state = { ...frame.state, players: { ...frame.state.players } };
    const issue = applyOperation(state, op, frame.session.catalog, undefined, context, before);
    if (issue) {
      // 操作単体の診断には、手順全体を照合したときのカード名と節の位置がない。
      const result = recording.preview(step.id, fields);
      if (!result.ok) return result;
      return yield* stopDraft({ ...issue.diagnostic, status: issue.status });
    }
    frame.operations.push(op);
    frame.state = state;
    appendFieldEntries(clauses, yield* walkFieldEntries(scope, before));
  }
  const usage = buildDefinitionUsage(step.state, frame.session.catalog,
    { id: step.id, actor: scope.actor, lifecycle: fields.lifecycle }, clauses);
  const failure = recording.record(step.id, { ...fields, clauses, ...usage,
    premises: frame.identityPremises });
  if (failure) return failure;
  frame.state = recording.state;
  return { ok: true, value: recording.finish() } as const;
}

/** 登場時に追加の選択を要しない召喚・セットを、対話入力と同じ手順で確定する。 */
export function commitBareProcedure(session: RouteSession, answer: BareProcedure) {
  const refusal = session.bookContext?.readOnly;
  if (refusal) return { ok: false as const, diagnostic: refusal };
  const frame = createDraftFrame(session);
  const result = recordBareDraft(frame, answer, false).next();
  if (result.done) return result.value;
  if ('kind' in result.value) {
    return { ok: false, diagnostic: draftProblem(frame, 'draft-answer-invalid') } as const;
  }
  const { status, ...diagnostic } = result.value;
  return { ok: false, diagnostic, ...(status && { status }) } as const;
}
