import {
  branchKey, collectPathConditions, getMoveLabels, matchesRecord, refuseRecord, replayBranch,
  type BranchId, type Catalog, type DecodeResult, type GameState, type HistoryNode, type NodeId,
  type ReadArchive,
} from '../core';
import type { CardLookup } from '../deck';
import { getWindowReplyName } from './responsePoints';
import { getBookArchive, readBookActionViews, readBookArchive } from './bookArchive';
import { findBlockedAction, findReplayHold, isRevisionReferenced, readReplayActions }
  from './bookHistory';
import { actionEditMessages } from './actionEditMessages';
import { getBookForkReview, getBookRevision, matchesBookPath, refuseDamagedRoute, writeBookHead,
  type BookBranchRef, type BookEditor, type BookRevision, type RouteBook } from './routeBook';
import { startRouteSession, type RouteSession } from './routeSession';
import { recordLanding } from './routeArchive';
import { commitMoveDraft, readMoveDraft } from './moveDraft';
import type { MoveDraft, NameSearch } from './draftTypes';
import { commitChoiceFork } from './bookChoices';
import { checkBranchStop, hasLandingAnnotation, retainReplyMark } from './branchAnnotations';
import { recordLandingFacts } from './landingRecord';

/** 共有する実行手順から、特定の枝の先端にだけ属する着地点を分ける。 */
export function stripBookLanding(record: HistoryNode): HistoryNode {
  if (!record.historical.landing) return record;
  const { landing, alternateLanding, landingBranches, ...history } = record.historical;
  const labels = getMoveLabels(record.executable);
  return { ...record, historical: { ...history, labels } };
}

function storeSession(book: RouteBook, previous: BookRevision, session: RouteSession,
  derivedName = previous.derivedName, repair?: BookEditor['repair']) {
  const tip = session.nodes.at(-1);
  const branch = { ...previous.branch, tip: tip?.executable.id ?? null };
  const actions = session.actions.map(action => action.nodeIds);
  const shouldRetainAnnotation = hasLandingAnnotation(previous)
    && !matchesBookPath(previous, branch.tip, actions);
  const isUndo = actions.length < previous.actions.length;
  let counter = session.counter;
  if (branch.fork?.kind === 'window' && branch.tip === branch.fork.nodeId) derivedName = undefined;
  if (repair || shouldRetainAnnotation || (branch.tip !== previous.branch.tip
    && isRevisionReferenced(book, previous, isUndo))) {
    branch.previousRevision = branch.revision;
    branch.revision = `revision-${++counter}`;
  }
  if (shouldRetainAnnotation && branch.notes) {
    branch.notes = { unresolved: branch.notes.unresolved, interruptionDetails: [] };
  }
  const nodes = { ...book.nodes };
  for (const record of session.nodes) {
    if (!nodes[record.executable.id]) nodes[record.executable.id] = stripBookLanding(record);
  }
  const landing = tip?.historical.landing;
  const path = session.nodes.map(row => row.executable);
  let landingFacts = previous.landingFacts;
  if (landing && landing !== previous.landing) landingFacts = recordLandingFacts(book.goals,
    landing, session.state, book.opening, session.catalog, path);
  const pathConditions = collectPathConditions(path);
  const { customName } = previous;
  const edit = branch.revision === previous.branch.revision ? previous.edit : undefined;
  let { change } = previous;
  if (branch.revision !== previous.branch.revision) {
    change = { kind: isUndo ? 'undo' : 'continue' };
    if (repair) change = { kind: 'repair' };
  }
  if (repair || isUndo) {
    const windows = new Set(session.state.history?.map(step => step.windowId));
    branch.criticalWindows = branch.criticalWindows.filter(id => windows.has(id));
  }
  const value = { branch, actions, parent: previous.parent, change,
    ...(previous.markedCard !== undefined && { markedCard: previous.markedCard }),
    ...(!shouldRetainAnnotation && previous.stopped && { stopped: previous.stopped }),
    ...(landing && landingFacts && { landingFacts }),
    ...(edit && { edit }), ...(derivedName && { derivedName }),
    ...(customName && { customName }), ...(landing && { landing }),
    ...(pathConditions?.length && { pathConditions }) };
  const updated = writeBookHead({ ...book, evidence: session.catalog.evidence },
    retainReplyMark({ nodes }, value), counter, nodes,
    repair?.firstActionIndex ?? previous.actions.length);
  return { book: updated, value: updated.revisions[branchKey(branch)] };
}

/** 通常の入力用 API からも、この枝と親の無誘発ルートを参照できるようにする。 */
export function bindBookEditor(book: RouteBook, value: BookRevision, session: RouteSession,
  repair?: BookEditor['repair']): BookEditor {
  const { id, revision } = value.branch;
  const ref = { id, revision };
  const forkReview = getBookForkReview(book, ref);
  const readOnly = refuseDamagedRoute(book)?.diagnostic;
  const bookContext = { ref, ...(readOnly && { readOnly }), archiveFor: (working: RouteSession) => {
    if (book.damage) return getBookArchive(book);
    if (repair?.forkProblem) return { ok: false as const, diagnostic: repair.forkProblem };
    const stored = storeSession(book, value, working, undefined, repair);
    const archive = getBookArchive(stored.book);
    return archive.ok ? { ...archive, branch: stored.value.branch } : archive;
  } };
  return { book, ref, session: { ...session, counter: BigInt(book.counter), bookContext },
    ...(forkReview && { forkReview }), ...(repair && { repair }) };
}

function replayBookPath(book: RouteBook, revision: BookRevision,
  catalog: Catalog, getCard: CardLookup,
  beforeNode?: (id: NodeId, state: GameState) => void,
  stopBefore?: NodeId): DecodeResult<{ editor: BookEditor; archive?: ReadArchive }> {
  const { branch, landing } = revision;
  const range = readReplayActions(book, revision, stopBefore);
  if (!range.ok) return range;
  const { actions, failure } = range.value;
  const evidence = new Map([...catalog.evidence, ...book.evidence].map(row => [row.id, row]));
  const combined = { ...catalog, evidence: [...evidence.values()] };
  const start = startRouteSession(book.deck, book.opening, combined, getCard);
  if (!start.ok) return start;
  const initial = { ...start.value, counter: BigInt(book.counter) };
  if (!branch.tip) return { ok: true, value: { editor: bindBookEditor(book, revision, initial) } };
  const read = readBookArchive(book);
  if (!read.ok) return read;
  const starts = new Set(actions.map(group => group[0]));
  const snapshots = new Map<NodeId, GameState>();
  const played = replayBranch(read.value, branch, combined, (node, state) => {
    if (starts.has(node.id)) snapshots.set(node.id, state);
    beforeNode?.(node.id, state);
  }, range.value.stopBefore);
  if (!played.ok) return played;
  if (failure) return { ok: false, diagnostic: failure };
  const path = played.value.path.map(node => node.id);
  if (actions.some(group => !group.length) || !matchesRecord(actions.flat(), path)) {
    return refuseRecord('node-id-mismatch', ['actions']);
  }
  const nodes = path.flatMap(id => book.nodes[id] ?? []);
  if (!stopBefore && landing && nodes.at(-1)?.executable.id === branch.tip) {
    const tip = nodes.at(-1)!;
    const labels = getMoveLabels(tip.executable, landing.manualNodeIds);
    nodes[nodes.length - 1] = { ...tip, historical: { ...tip.historical, landing, labels } };
  }
  const session = { ...initial, nodes, state: played.value.state,
    actions: actions.map(nodeIds => ({ nodeIds, before: snapshots.get(nodeIds[0])! })) };
  return { ok: true, value: { editor: bindBookEditor(book, revision, session),
    archive: read.value } };
}

/** 操作の開始盤面は再生中に拾い、正本には保存しない。 */
export function replayBookRevision(book: RouteBook, target: BranchId | BookBranchRef,
  catalog: Catalog, getCard: CardLookup, beforeNode?: (id: NodeId, state: GameState) => void,
  stopBefore?: NodeId): DecodeResult<RouteSession> {
  const found = getBookRevision(book, target);
  if (!found.ok) return found;
  const replay = replayBookPath(book, found.value, catalog, getCard, beforeNode, stopBefore);
  return replay.ok ? { ok: true, value: replay.value.editor.session } : replay;
}

/** 現行版だけを編集対象として開き、保持した過去の版への上書きを防ぐ。 */
export function openBookBranch(book: RouteBook, id: BranchId, catalog: Catalog,
  getCard: CardLookup): DecodeResult<BookEditor> {
  const found = getBookRevision(book, id);
  if (!found.ok) return found;
  const { actions, branch } = found.value;
  const firstActionIndex = findBlockedAction(book, found.value);
  const replay = replayBookPath(book, found.value, catalog, getCard, undefined,
    actions[firstActionIndex]?.[0]);
  if (!replay.ok) return replay;
  const { editor, archive } = replay.value;
  if (firstActionIndex < 0 || !archive) return { ok: true, value: editor };
  const { rows, problems } = readBookActionViews(book, archive, found.value, firstActionIndex);
  const fork = branch.fork;
  const anchor = fork?.kind === 'choice' ? fork.alternativeNodeId ?? fork.nodeId : fork?.nodeId;
  const missingFork = anchor
    && !editor.session.actions.some(action => action.nodeIds.includes(anchor));
  const diagnostic = findReplayHold(book, actions[firstActionIndex]);
  const repair = { firstActionIndex, suffix: rows, suffixProblems: problems,
    ...(diagnostic && { diagnostic }),
    label: actionEditMessages.review, ...(missingFork && { forkProblem: {
      code: 'repair-before-fork', reason: actionEditMessages['repair-before-fork'], path: ['fork'],
    } }) };
  return { ok: true, value: bindBookEditor(book, found.value, editor.session, repair) };
}

/** 一操作が確定したときだけ、そのノードと操作境界を含む新しい正本を返す。 */
export function commitBookAction(editor: BookEditor,
  compose: (session: RouteSession) => DecodeResult<RouteSession>,
  currentBook = editor.book): DecodeResult<BookEditor> {
  const refusal = refuseDamagedRoute(currentBook) ?? refuseDamagedRoute(editor.book);
  if (refusal) return refusal;
  if (editor.repair?.forkProblem) return { ok: false, diagnostic: editor.repair.forkProblem };
  const stopped = checkBranchStop(editor.book, editor.ref);
  if (stopped) return stopped;
  const result = compose(editor.session);
  if (!result.ok) return result;
  const session = result.value;
  const added = session.actions[editor.session.actions.length];
  if (session.actions.length !== editor.session.actions.length + 1
    || added.before !== editor.session.state || !added.nodeIds.length) {
    return refuseRecord('node-id-mismatch', ['actions']);
  }
  return { ok: true, value: updateBookSession(editor, session) };
}

/** 通常の入力フォームの質問と拒否を返し、下書きが完成したときだけ正本を更新する。 */
export function commitBookDraft(editor: BookEditor, draft: MoveDraft, searchCards?: NameSearch,
  currentBook = editor.book) {
  const { book, ref } = editor;
  const refusal = refuseDamagedRoute(currentBook) ?? refuseDamagedRoute(book);
  const stopped = refusal ?? (!draft.choiceFork && checkBranchStop(book, ref));
  if (stopped) return { kind: 'refusal' as const, diagnostic: stopped.diagnostic, draft,
    preview: refusal ? { state: editor.session.state, operations: [] }
      : readMoveDraft(editor.session, draft, searchCards).preview };
  const result = commitMoveDraft(editor.session, draft, searchCards);
  if (result.kind !== 'complete') return result;
  if (draft.choiceFork) {
    const fork = commitChoiceFork(editor, draft.choiceFork, result.session);
    if (!fork.ok) return { kind: 'refusal' as const, diagnostic: fork.diagnostic, draft,
      preview: result.preview };
    return { ...result, session: fork.value.session, editor: fork.value };
  }
  if (editor.repair?.forkProblem) return { kind: 'refusal' as const,
    diagnostic: editor.repair.forkProblem, draft, preview: result.preview };
  let derivedName: string | undefined;
  if (draft.request.kind === 'windowResponse') {
    derivedName = getWindowReplyName(editor.session, editor.session.nodes.at(-1)!,
      result.session.nodes.at(-1), editor.session.state, result.session.state);
  }
  const updated = updateBookSession(editor, result.session, derivedName);
  return { ...result, session: updated.session, editor: updated };
}

/** 確定、取り消し、着地点のいずれも、編集用の盤面と正本を一緒に更新する。 */
export function updateBookSession(editor: BookEditor, session: RouteSession,
  derivedName?: string): BookEditor {
  if (editor.book.damage || session.bookContext?.readOnly) return editor;
  const previous = editor.book.revisions[branchKey(editor.ref)];
  const { book, value } = storeSession(editor.book, previous, session, derivedName, editor.repair);
  return bindBookEditor(book, value, session);
}

/** 入力と同じ経路・視点で着地点を記録し、兄弟の着地点を保つ。 */
export function recordBookLanding(editor: BookEditor, currentBook = editor.book):
  DecodeResult<BookEditor> {
  const refusal = refuseDamagedRoute(currentBook) ?? refuseDamagedRoute(editor.book);
  if (refusal) return refusal;
  if (editor.repair?.forkProblem) return { ok: false, diagnostic: editor.repair.forkProblem };
  const stopped = checkBranchStop(editor.book, editor.ref);
  if (stopped) return stopped;
  const recorded = recordLanding(editor.session);
  if (!recorded.ok) return recorded;
  return { ok: true, value: updateBookSession(editor, recorded.value) };
}
