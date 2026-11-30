import { checkDeclaredName, checkReservedInstance, findEffectDefinition, getChoiceDeckPlayer,
  matchesRecord, sharesSlot,
  type ClauseOutcome, type EffectDefinition, type RecordedChoice } from '../core';
import { draftProblem, findDraftCardName, stopDraft } from './draftQuestions';
import type { ChoiceDraftOrigin, DraftAnswer, DraftFrame, DraftQuestion, Walk } from './draftTypes';
import { forkMessages } from './forkMessages';
import { manualMessages } from './manualMessages';

/** 節の説明は定義の文を優先し、省略された場合も内部キーを表示しない。 */
export function describeForkChoice(entry: EffectDefinition['clauses'][number] | undefined,
  choice: RecordedChoice) {
  if (entry?.sourceText) return entry.sourceText;
  if (entry?.capability === 'supported') {
    const { action } = entry;
    if (action.kind === 'move') return action.reason === 'material' ? manualMessages.zones.material
      : manualMessages.reasons[action.reason];
    if (action.kind in manualMessages.kinds) {
      return manualMessages.kinds[action.kind as keyof typeof manualMessages.kinds];
    }
  }
  return forkMessages.choices[choice.kind];
}

/** 選択を表示できない理由を一覧と入力の両方に返す。 */
export function choiceProblem(code: keyof typeof forkMessages.choiceProblems,
  origin: ChoiceDraftOrigin) {
  return { code, reason: forkMessages.choiceProblems[code](origin.cardName),
    nodeId: origin.record.executable.id,
    clauseKey: origin.clause.clauseKey, path: ['clauses', origin.clause.clauseKey,
      'choices', origin.choice.choiceKey] };
}

function selectedIds(choice: RecordedChoice, question: DraftQuestion): readonly string[] {
  if ('cards' in choice) return choice.cards.map((id, i) => {
    const deck = getChoiceDeckPlayer(choice.fromDeck, i);
    if (deck === undefined) return id;
    const hand = choice.fromHand?.[i];
    const row = question.candidates.find(({ card }) => {
      if (card?.instanceId !== id) return false;
      const { location } = card;
      if (deck) return location.zone === 'deck' && location.player === deck;
      if (hand) return location.zone === 'hand' && location.player === hand;
      return location.zone !== 'deck';
    });
    return row?.id ?? id;
  });
  return [choice.kind === 'option' ? choice.optionKey : String(choice.konamiId)];
}

/** 所在から自動で一意に決まった選択は、別の値を入力する対象にしない。 */
export function* acceptFixedChoice(frame: DraftFrame, choice: RecordedChoice):
  Walk<RecordedChoice> {
  const fork = frame.choiceFork;
  if (fork && fork.choice.choiceKey === choice.choiceKey
    && fork.clause.clauseKey === frame.legend.clauseKey) {
    return yield* stopDraft(choiceProblem('choice-only-value', fork));
  }
  return choice;
}

function getAlternativeQuestion(frame: DraftFrame, origin: ChoiceDraftOrigin, q: DraftQuestion) {
  const { choice } = origin;
  const old = selectedIds(choice, q);
  const accept = (id: string) => q.maximum > 1 || old.length !== 1 || id !== old[0];
  const entry = q.effect && findEffectDefinition(frame.session.catalog, q.effect)
    ?.clauses.find(row => row.key === q.clauseKey);
  const declared = entry?.choices.find(row => row.key === choice.choiceKey);
  const node = origin.record.executable;
  const link = node.lifecycle.kind === 'activate' ? node.lifecycle.link
    : frame.state.chain?.links.filter(row => row.status !== 'resolved').at(-1)?.link;
  const index = node.clauses.findIndex(row => row.clauseKey === origin.clause.clauseKey
    && row.choices.some(value => value.choiceKey === choice.choiceKey));
  function acceptsName(konamiId: number | undefined) {
    if (declared?.kind !== 'declareName' || konamiId === undefined) return true;
    const declaration = { kind: 'declareName', player: node.actor, konamiId,
      historyKey: declared.distinctWithin ?? declared.key } as const;
    const issue = checkDeclaredName(declared, declaration, frame.session.catalog, node,
      index, frame.state.declarations, frame.state, link);
    return !issue || issue.status === '情報不足';
  }
  const cost = entry?.capability === 'supported' && entry.action.kind === 'move'
    && entry.action.cause === 'cost';
  const selector = declared?.kind === 'declareName' && declared.selector;
  const choices = [...q.candidates];
  for (const konamiId of (selector && selector.konamiIds) || []) {
    const label = findDraftCardName(frame.session, konamiId);
    if (label && !choices.some(row => row.konamiId === konamiId)) {
      choices.push({ id: String(konamiId), konamiId, label });
    }
  }
  const candidates = choices.filter(row => accept(row.id) && acceptsName(row.konamiId)
    && (!row.diagnostic || row.diagnostic.status === '情報不足')
    && !(cost && row.card?.location.zone === 'hand' && checkReservedInstance(frame.state,
      row.card.instanceId, [], 'reserved-hand-cost'))).map(row =>
    row.diagnostic && row.card?.location.zone !== 'hand'
      && !['deck-selection-unknown', 'deck-presence-unknown'].includes(row.diagnostic.code)
      ? { ...row, finding: row.diagnostic, diagnostic: undefined } : row);
  const count = candidates.length;
  const hasNewMember = q.maximum > 0 && candidates.some(candidate => !old.includes(candidate.id));
  const canResize = q.minimum < old.length || Math.min(count, q.maximum) > old.length;
  const search = choice.kind === 'declareName' && q.search;
  const canSearch = search && (!selector || (!selector.konamiIds && !selector.relation));
  if (!canSearch && !(count >= q.minimum && (hasNewMember || canResize))) return;
  return { ...q, candidates, names: undefined, search: search
    ? (query: string) => search(query).filter(row => accept(row.id) && acceptsName(row.konamiId))
    : undefined };
}

function answerEarlierQuestion(frame: DraftFrame, origin: ChoiceDraftOrigin,
  q: DraftQuestion): DraftAnswer | undefined {
  const node = origin.record.executable;
  const rows = node.clauses;
  const outcome = rows.find(row => row.clauseKey === q.clauseKey
    && (!row.effect || matchesRecord(row.effect, q.effect)));
  const choice = outcome?.choices.find(row => row.choiceKey === q.choiceKey);
  if (choice && (q.kind === choice.kind || q.kind === 'searchName')) {
    if (choice.kind === 'declareName') return { kind: 'name', konamiId: choice.konamiId };
    const ids = selectedIds(choice, q);
    if (ids.every(id => q.candidates.some(row => row.id === id))) return { kind: 'select', ids };
    const originals = frame.state.identitySources ?? frame.state.cards;
    const identity = originals.find(row => row.instanceId === ids[0])?.identity;
    if (identity?.kind === 'known') return { kind: 'name', konamiId: identity.konamiId };
  }
  if (q.kind === 'clauseStatus' && outcome) {
    let status = 'apply';
    if (outcome.status === 'skipped') status = 'skip';
    if (outcome.status === 'failed') status = outcome.operations.length ? 'partial' : 'fail';
    return { kind: 'select', ids: [status] };
  }
  if (q.kind === 'manualClause' && outcome) {
    return { kind: 'manual', operations: outcome.operations,
      status: outcome.status === 'failed' ? 'failed' : 'applied' };
  }
  return answerEarlierOperand(origin, q, outcome);
}

function answerEarlierOperand(origin: ChoiceDraftOrigin, q: DraftQuestion, outcome?: ClauseOutcome):
  DraftAnswer | undefined {
  const node = origin.record.executable;
  const operations = outcome?.operations ?? node.clauses.flatMap(row => row.operations);
  const summon = operations.find(op => op.kind === 'summon');
  const move = operations.find(op => (op.kind === 'move' || op.kind === 'summon')
    && (!q.operand || q.operand.instanceId === op.card.instanceId));
  const to = move && 'to' in move ? move.to : undefined;
  let id: string | undefined;
  if (q.kind === 'source') id = summon?.card.instanceId;
  if (q.kind === 'materials' && summon) {
    return { kind: 'select', ids: summon.materials.map(row => row.card.instanceId) };
  }
  if (q.kind === 'effect' || q.kind === 'auxiliaryEffect') {
    id = q.candidates.find(row => node.versions.definitions.some(pin =>
      matchesRecord(row.effect, pin)))?.id;
    if (!id && q.minimum === 0) return { kind: 'select', ids: [] };
  }
  if (q.kind === 'slot' && to && 'controller' in to) {
    id = q.candidates.find(row => row.slot && sharesSlot(row.slot, to))?.id;
  }
  if (q.kind === 'face' && to && 'face' in to) id = to.face;
  if (q.kind === 'position' && to && 'position' in to) {
    id = to.face === 'down' && q.candidates.some(row => row.id === 'down') ? 'down' : to.position;
  }
  if (q.kind === 'operand' && move && 'card' in move) id = move.card.instanceId;
  return id === undefined ? undefined : { kind: 'select', ids: [id] };
}

/** 記録した選択までだけ回答を補い、それ以降は通常の入力と同じ質問を渡す。 */
export function* guideChoiceDraft<T>(frame: DraftFrame, origin: ChoiceDraftOrigin,
  walk: Walk<T>): Walk<T> {
  const { nodeId } = frame.state.history?.at(-1) ?? {};
  const original = origin.record.executable;
  if (original.actor === 'opponent') return yield* stopDraft(choiceProblem('choice-by-opponent',
    origin));
  if ((nodeId ?? null) !== original.parentId
    || !matchesRecord(frame.session.bookContext?.ref, origin.branch)) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  let step = walk.next();
  while (!step.done) {
    const question = step.value;
    if (!('kind' in question)) return yield* stopDraft(question);
    if (question.clauseKey === origin.clause.clauseKey && question.choiceKey ===
      origin.choice.choiceKey && question.kind === origin.choice.kind) {
      const next = getAlternativeQuestion(frame, origin, question);
      if (!next) return yield* stopDraft(choiceProblem('choice-only-value', origin));
      const answer = yield next;
      const ids = answer.kind === 'select' ? answer.ids : [];
      const old = selectedIds(origin.choice, question);
      const same = answer.kind === 'name' ? old.includes(String(answer.konamiId))
        : ids.length === old.length && ids.every(id => old.includes(id));
      if (same) return yield* stopDraft(choiceProblem('choice-unchanged', origin));
      const selected = ids.map(id => next.candidates.find(row => row.id === id));
      if (selected.includes(undefined)) {
        return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
      }
      const blocked = selected.find(row => row?.diagnostic);
      if (blocked?.diagnostic) return yield* stopDraft(blocked.diagnostic);
      if (answer.kind === 'name' && origin.choice.kind !== 'declareName') {
        return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
      }
      step = walk.next(answer);
      while (!step.done) step = walk.next(yield step.value);
      return step.value;
    }
    const prior = answerEarlierQuestion(frame, origin, question);
    if (!prior) break;
    step = walk.next(prior);
  }
  return yield* stopDraft(choiceProblem('choice-origin-unavailable', origin));
}
