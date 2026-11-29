import type { ClauseOutcome, EffectClause, ProcessingMode } from '../core';
import { draftProblem, readSelection, stopDraft } from './draftQuestions';
import type { DraftFrame, ManualNotes, Walk } from './draftTypes';
import { manualMessages as messages } from './manualMessages';
import { buildManualOperation, listVocabulary, type ManualFrame } from './manualOperations';
import type { EffectFrame } from './effectCandidates';
import { startManualPreview } from './manualPreview';
import { moveMessages } from './moveMessages';

type Status = 'applied' | 'failed';

function* acceptNotes(frame: DraftFrame, notes: ManualNotes) {
  if (!notes.playerChoice.trim()) {
    return yield* stopDraft(draftProblem(frame, 'manual-choice-empty'));
  }
  if (!notes.evidenceNote.trim()) {
    return yield* stopDraft(draftProblem(frame, 'manual-basis-empty'));
  }
  const evidence = frame.session.catalog.evidence;
  if (notes.evidenceIds?.some(id => !evidence.some(row => row.id === id))) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  frame.manual.notes = notes;
}

/** 同じ手順の各節と補助定義を通じ、説明と根拠は一度だけ入力する。 */
export function* readManualProcessing(frame: ManualFrame): Walk<ProcessingMode | undefined> {
  if (!frame.manual.notes && !frame.manual.needsNotes) return;
  if (!frame.manual.notes) {
    const candidates = frame.session.catalog.evidence.map(row => ({ id: row.id, label: row.url }));
    const answer = yield { ...frame.legend, kind: 'manualNotes', minimum: 0,
      maximum: candidates.length, candidates };
    if (answer.kind !== 'notes') {
      return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
    }
    yield* acceptNotes(frame, answer.notes);
  }
  const { playerChoice, evidenceNote, evidenceIds = [], remainingUnknowns = [] }
    = frame.manual.notes!;
  return { mode: 'manual', committedAt: frame.step.id, playerChoice, evidenceNote, evidenceIds,
    remainingUnknowns };
}

/** 定義のない処理も未対応の節も、同じ質問で操作を追加・削除する。 */
export function* walkManualList(frame: ManualFrame,
  authored?: { frame: EffectFrame; entry: EffectClause }
): Walk<{ operations: ClauseOutcome['operations']; status: Status }> {
  const preview = startManualPreview(frame, authored);
  frame.manual.needsNotes = true;
  const legend = frame.legend;
  const { operations } = preview;
  while (true) {
    frame.legend = legend;
    const candidates: { id: string; label: string }[] = listVocabulary(messages.kinds)
      .flatMap(row => row.id === 'draw' ? [row, { id: 'opponentDraw',
        label: messages.chooseOpponentDraw }] : [row]);
    candidates.push({ id: 'finish', label: messages.finish });
    if (frame.phase === 'resolution') candidates.push({ id: 'failed', label: messages.failed });
    if (operations.length) candidates.push({ id: 'remove', label: messages.remove });
    const answer = yield { ...legend, kind: 'manualClause', minimum: 1, maximum: 1, candidates,
      ...(authored && { code: 'manual-required' as const, notice: moveMessages.manualClause }),
      ...(preview.incomplete && { notice: preview.incomplete.reason,
        diagnostic: preview.incomplete }) };
    if (answer.kind === 'manual') {
      if ((answer.status === 'failed' && frame.phase !== 'resolution')
        || answer.operations.some(op => !Object.hasOwn(messages.kinds, op.kind))) {
        return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
      }
      if (answer.notes) yield* acceptNotes(frame, answer.notes);
      preview.reset();
      yield* preview.append(answer.operations);
      if (preview.incomplete && !authored) return yield* stopDraft(preview.incomplete);
      return { operations, status: answer.status };
    }
    const [{ id }] = yield* readSelection(frame, answer, candidates, 1, 1);
    if (id === 'finish' || id === 'failed') {
      if (preview.incomplete && !authored) return yield* stopDraft(preview.incomplete);
      return { operations, status: id === 'finish' ? 'applied' : 'failed' };
    }
    if (id === 'remove') preview.remove();
    else {
      const kind = id === 'opponentDraw' ? 'draw'
        : listVocabulary(messages.kinds).find(row => row.id === id)!.id;
      frame.legend = { ...legend, action: kind, byHand: true };
      yield* preview.append([yield* buildManualOperation(frame, kind,
        id === 'opponentDraw' ? 'opponent' : 'self')]);
    }
  }
}
