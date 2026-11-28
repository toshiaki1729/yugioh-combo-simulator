import { checkReservedInstance, type FieldSlot } from '../core';
import { commitBareProcedure, type BareProcedure } from './bareProcedures';
import { getTributeCount, listProcedureCards, listProcedureMaterials, listProcedurePositions,
  listProcedureSlots, matchesProcedureSource, type ProcedureKind } from './procedureChoices';
import { cardCandidate, draftProblem, pick, pickOperand, stopDraft } from './draftQuestions';
import type { DraftCompletion, DraftFrame, Walk } from './draftTypes';

/** 共有枠も含めて、ゾーンと枠の両方を回答で識別する。 */
export function slotCandidate(slot: FieldSlot) {
  return { id: [slot.zone, 'player' in slot && slot.player, 'slot' in slot && slot.slot].join('/'),
    slot };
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
  const result = commitBareProcedure(session, answer);
  if (!result.ok) return yield* stopDraft(result.diagnostic);
  const nodes = result.value.nodes.slice(session.nodes.length);
  frame.state = result.value.state;
  frame.operations.push(...nodes.flatMap(row => row.executable.clauses.flatMap(c => c.operations)));
  return { kind: 'procedure', session: result.value, nodes };
}
