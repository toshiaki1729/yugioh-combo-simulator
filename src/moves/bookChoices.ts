import { findEffectDefinition, matchesRecord, refuseRecord, type ClauseOutcome, type DecodeResult,
  type Diagnostic, type HistoryNode, type NodeId, type RecordedChoice } from '../core';
import { getBoardCardName } from './board';
import { openChoicePrefix, publishBookFork } from './bookFork';
import { choiceProblem, describeForkChoice } from './choiceDraft';
import type { ChoiceDraftOrigin, DraftRequest, MoveDraft, NameSearch } from './draftTypes';
import { forkMessages } from './forkMessages';
import { readMoveDraft } from './moveDraft';
import { refuseDamagedRoute, type BookBranchRef, type BookEditor } from './routeBook';
import type { RouteSession } from './routeSession';

/** 同じキーを持つ別の手順と区別するため、枝・版・節を一緒に返す。 */
export interface BookChoicePoint {
  branch: BookBranchRef;
  nodeId: NodeId;
  clauseKey: string;
  choiceKey: string;
  description: string;
  diagnostic?: Diagnostic;
}

function getOriginRequest(record: HistoryNode): DraftRequest | undefined {
  const { lifecycle, clauses } = record.executable;
  if (lifecycle.kind === 'activate') {
    return { kind: 'activation', source: lifecycle.link.source.instanceId };
  }
  if (lifecycle.kind === 'resolve') return { kind: 'resolution', linkId: lifecycle.linkId };
  if (lifecycle.kind !== 'procedure') return;
  const summon = clauses.flatMap(row => row.operations).find(row => row.kind === 'summon');
  if (!summon) return;
  const method = summon.treatedAs ?? summon.method;
  if (method === 'normal' && summon.to.face === 'down') {
    return { kind: 'procedure', procedure: 'monsterSet' };
  }
  if (method === 'xyz' || method === 'link' || method === 'synchro' || method === 'normal') {
    return { kind: 'procedure', procedure: method };
  }
  return { kind: 'specialProcedure' };
}

function getClauseDefinition(session: RouteSession, record: HistoryNode, clause: ClauseOutcome) {
  const node = record.executable;
  const point = node.lifecycle;
  const link = point.kind === 'resolve'
    ? session.state.chain?.links.find(row => row.link.id === point.linkId)?.link : undefined;
  const pin = clause.effect ?? (point.kind === 'activate' ? point.link.effect : link?.effect);
  return pin ? findEffectDefinition(session.catalog, pin) : node.versions.definitions
    .map(ref => findEffectDefinition(session.catalog, ref))
    .find(def => def?.timing.opportunity === 'procedure');
}

function prepareChoice(editor: BookEditor, record: HistoryNode, clause: ClauseOutcome,
  choice: RecordedChoice, searchCards?: NameSearch) {
  const { session } = editor;
  const node = record.executable;
  const definition = getClauseDefinition(session, record, clause);
  const entry = definition?.clauses.find(row => row.key === clause.clauseKey);
  const cardName = getBoardCardName(session, definition ? { kind: 'known',
    konamiId: definition.konamiId } : { kind: 'anonymous', attributes: {} });
  const origin = { branch: editor.ref, record, clause, choice, cardName };
  const point = { branch: editor.ref, nodeId: node.id, clauseKey: clause.clauseKey,
    choiceKey: choice.choiceKey, description: describeForkChoice(entry, choice) };
  const request = getOriginRequest(record);
  const draft: MoveDraft | undefined = request && { request, choiceFork: origin, answers: [] };
  let diagnostic: Diagnostic | undefined;
  if (node.actor === 'opponent') diagnostic = choiceProblem('choice-by-opponent', origin);
  else if (!draft || !entry || node.clauses.filter(row => row.clauseKey === clause.clauseKey
    && row.choices.some(value => value.choiceKey === choice.choiceKey)).length !== 1) {
    diagnostic = choiceProblem('choice-origin-unavailable', origin);
  }
  else {
    const read = readMoveDraft(session, draft, searchCards);
    if (read.kind === 'refusal') diagnostic = read.diagnostic;
  }
  return { point: { ...point, ...(diagnostic && { diagnostic }) }, draft };
}

/** 指定した手の記録上の選択を列挙する。診断付きの行は分岐を開始できない。 */
export function listBookChoices(editor: BookEditor, nodeId: NodeId, searchCards?: NameSearch):
  DecodeResult<BookChoicePoint[]> {
  const record = editor.session.nodes.find(row => row.executable.id === nodeId);
  if (!record) return refuseRecord('missing-entry', ['nodes'], nodeId);
  if (!record.executable.clauses.some(row => row.choices.length)) return { ok: true, value: [] };
  const { catalog, getCard } = editor.session;
  const prefix = openChoicePrefix(editor.book, editor.ref.id, nodeId, catalog, getCard);
  if (!prefix.ok) return prefix;
  const staged = { ...editor, session: prefix.value };
  return { ok: true, value: record.executable.clauses.flatMap(clause => clause.choices.map(choice =>
    prepareChoice(staged, record, clause, choice, searchCards).point)) };
}

/** 選択の時点の盤面で下書きを開く。確定前は元の正本と採番位置を保つ。 */
export function startChoiceForkDraft(editor: BookEditor, point: BookChoicePoint,
  searchCards?: NameSearch): DecodeResult<{ editor: BookEditor; draft: MoveDraft }> {
  const refusal = refuseDamagedRoute(editor.book);
  if (refusal) return refusal;
  if (!matchesRecord(editor.ref, point.branch)
    || editor.book.heads[editor.ref.id] !== editor.ref.revision) {
    return refuseRecord('missing-entry', ['revisions']);
  }
  const { nodeId, clauseKey, choiceKey } = point;
  const record = editor.session.nodes.find(row => row.executable.id === nodeId);
  const clause = record?.executable.clauses.find(row => row.clauseKey === clauseKey
    && row.choices.some(value => value.choiceKey === choiceKey));
  const choice = clause?.choices.find(row => row.choiceKey === choiceKey);
  if (!record || !clause || !choice) return refuseRecord('missing-entry', ['choices'], choiceKey);
  const { catalog, getCard } = editor.session;
  const prefix = openChoicePrefix(editor.book, editor.ref.id, nodeId, catalog, getCard);
  if (!prefix.ok) return prefix;
  const staged = { ...editor, session: prefix.value };
  const result = prepareChoice(staged, record, clause, choice, searchCards);
  if (result.point.diagnostic) return { ok: false, diagnostic: result.point.diagnostic };
  return { ok: true, value: { editor: staged, draft: result.draft! } };
}

/** 選び直した節の結果から枝名を決め、後で入力した別のサーチと区別する。 */
export function commitChoiceFork(editor: BookEditor, origin: ChoiceDraftOrigin,
  session: RouteSession): DecodeResult<BookEditor> {
  const refusal = refuseDamagedRoute(editor.book);
  if (refusal) return refusal;
  const records = session.nodes.slice(editor.session.nodes.length);
  const alternative = records[0].executable;
  const { clauseKey } = origin.clause;
  const { choiceKey } = origin.choice;
  const changed = alternative.clauses.find(row => row.clauseKey === clauseKey
    && row.choices.some(choice => choice.choiceKey === choiceKey));
  const choice = changed?.choices.find(row => row.choiceKey === choiceKey);
  if (!choice || matchesRecord(origin.choice, choice)) {
    return { ok: false, diagnostic: choiceProblem('choice-unchanged', origin) };
  }
  const definition = getClauseDefinition(editor.session, origin.record, origin.clause);
  const entry = definition?.clauses.find(row => row.key === clauseKey);
  const names = alternative.clauses.flatMap(row => {
    if (row !== changed && !(matchesRecord(row.effect, changed?.effect)
      && definition?.clauses.some(item => item.key === row.clauseKey
        && item.subjectChoice === choiceKey))) return [];
    return row.operations.flatMap(op => {
      if (op.kind !== 'move' || op.reason !== 'addToHand' || op.card.location.zone !== 'deck'
        || op.to.zone !== 'hand' || !('cards' in choice)
        || !choice.cards.includes(op.card.instanceId)) return [];
      const card = session.state.cards.find(row => row.instanceId === op.card.instanceId);
      return card ? [getBoardCardName(session, card.identity)] : [];
    });
  });
  const name = names.length ? forkMessages.searchBranch(names.join('・'))
    : forkMessages.choiceBranch(describeForkChoice(entry, choice));
  const point = { kind: 'choice', nodeId: origin.record.executable.id, clauseKey, choiceKey,
    alternative } as const;
  return publishBookFork(editor.book, editor.ref.id, point, session.catalog, session.getCard,
    records, session.counter, name);
}
