import {
  branchKey, collectPathConditions, getProcessingLabels, matchesRecord, refuseRecord, replayBranch,
  type BranchId, type Catalog, type DecodeResult, type GameState, type HistoryNode, type NodeId,
} from '../core';
import type { CardLookup } from '../deck';
import { getWindowReplyName } from './responsePoints';
import { getBookArchive, readBookArchive } from './bookArchive';
import { getBookRevision, writeBookHead, type BookBranchRef, type BookEditor,
  type BookRevision, type RouteBook } from './routeBook';
import { startRouteSession, type RouteSession } from './routeSession';
import { recordLanding } from './routeArchive';
import { commitMoveDraft } from './moveDraft';
import type { MoveDraft, NameSearch } from './draftTypes';
import { commitChoiceFork } from './bookChoices';

/** 共有する実行手順から、特定の枝の先端にだけ属する着地点を分ける。 */
export function stripBookLanding(record: HistoryNode): HistoryNode {
  if (!record.historical.landing) return record;
  const { landing, alternateLanding, landingBranches, ...history } = record.historical;
  const labels = getProcessingLabels(record.executable.processing, []);
  return { ...record, historical: { ...history, labels } };
}

function storeSession(book: RouteBook, previous: BookRevision, session: RouteSession,
  derivedName = previous.derivedName) {
  const tip = session.nodes.at(-1);
  const branch = { ...previous.branch, tip: tip?.executable.id ?? null };
  let counter = session.counter;
  const isUndo = session.actions.length < previous.actions.length;
  if (branch.fork?.kind === 'window' && branch.tip === branch.fork.nodeId) derivedName = undefined;
  // 取り消した後も旧版の分岐元をたどれ、着地点では当時の比較元を読めるようにする。
  if (branch.tip !== previous.branch.tip && Object.values(book.revisions).some(row => {
    const baseline = row.landing?.baseline;
    if (row !== previous && baseline?.id === branch.id && baseline.revision === branch.revision
      && baseline.tip === previous.branch.tip) return true;
    const isRetained = row.branch.revision !== book.heads[row.branch.id];
    return isUndo && isRetained && row.parent?.id === branch.id
      && row.parent.revision === branch.revision;
  })) {
    branch.previousRevision = branch.revision;
    branch.revision = `revision-${++counter}`;
  }
  const actions = session.actions.map(action => action.nodeIds);
  const nodes = { ...book.nodes };
  for (const record of session.nodes) {
    if (!nodes[record.executable.id]) nodes[record.executable.id] = stripBookLanding(record);
  }
  const landing = tip?.historical.landing;
  const pathConditions = landing && collectPathConditions(session.nodes.map(row => row.executable));
  const { customName } = previous;
  const edit = branch.revision === previous.branch.revision ? previous.edit : undefined;
  const value = { branch, actions, parent: previous.parent, ...(edit && { edit }),
    ...(derivedName && { derivedName }),
    ...(customName && { customName }), ...(landing && { landing }),
    ...(pathConditions?.length && { pathConditions }) };
  return { book: writeBookHead({ ...book, evidence: session.catalog.evidence }, value,
    counter, nodes), value };
}

/** 通常の入力用 API からも、この枝と親の無誘発ルートを参照できるようにする。 */
export function bindBookEditor(book: RouteBook, value: BookRevision, session: RouteSession):
  BookEditor {
  const { id, revision } = value.branch;
  const ref = { id, revision };
  const bookContext = { ref, archiveFor: (working: RouteSession) =>
    getBookArchive(storeSession(book, value, working).book) };
  return { book, ref, session: { ...session, counter: BigInt(book.counter), bookContext } };
}

/** 操作の開始盤面は再生中に拾い、正本には保存しない。 */
export function replayBookRevision(book: RouteBook, target: BranchId | BookBranchRef,
  catalog: Catalog, getCard: CardLookup,
  beforeNode?: (id: NodeId, state: GameState) => void,
  stopBefore?: NodeId): DecodeResult<RouteSession> {
  const found = getBookRevision(book, target);
  if (!found.ok) return found;
  const { branch, landing } = found.value;
  let { actions } = found.value;
  if (stopBefore) {
    const index = actions.findIndex(group => group.includes(stopBefore));
    if (index < 0) return refuseRecord('missing-entry', ['actions'], stopBefore);
    const final = actions[index].slice(0, actions[index].indexOf(stopBefore));
    actions = [...actions.slice(0, index), ...(final.length ? [final] : [])];
  }
  const evidence = new Map([...catalog.evidence, ...book.evidence].map(row => [row.id, row]));
  const combined = { ...catalog, evidence: [...evidence.values()] };
  const start = startRouteSession(book.deck, book.opening, combined, getCard);
  if (!start.ok) return start;
  const initial = { ...start.value, counter: BigInt(book.counter) };
  if (!branch.tip) return { ok: true, value: bindBookEditor(book, found.value, initial).session };
  const read = readBookArchive(book);
  if (!read.ok) return read;
  const starts = new Set(actions.map(group => group[0]));
  const snapshots = new Map<NodeId, GameState>();
  const played = replayBranch(read.value, branch, combined, (node, state) => {
    if (starts.has(node.id)) snapshots.set(node.id, state);
    beforeNode?.(node.id, state);
  }, stopBefore);
  if (!played.ok) return played;
  const path = played.value.path.map(node => node.id);
  if (actions.some(group => !group.length) || !matchesRecord(actions.flat(), path)) {
    return refuseRecord('node-id-mismatch', ['actions']);
  }
  const nodes = path.map(id => book.nodes[id]);
  if (!stopBefore && landing) {
    const tip = nodes.at(-1)!;
    const labels = getProcessingLabels(tip.executable.processing, landing.manualNodeIds);
    nodes[nodes.length - 1] = { ...tip, historical: { ...tip.historical, landing, labels } };
  }
  const session = { ...initial, nodes, state: played.value.state,
    actions: actions.map(nodeIds => ({ nodeIds, before: snapshots.get(nodeIds[0])! })) };
  return { ok: true, value: bindBookEditor(book, found.value, session).session };
}

/** 現行版だけを編集対象として開き、保持した過去の版への上書きを防ぐ。 */
export function openBookBranch(book: RouteBook, id: BranchId, catalog: Catalog,
  getCard: CardLookup): DecodeResult<BookEditor> {
  const session = replayBookRevision(book, id, catalog, getCard);
  if (!session.ok) return session;
  const ref = { id, revision: book.heads[id] };
  return { ok: true, value: { book, ref, session: session.value } };
}

/** 一操作が確定したときだけ、そのノードと操作境界を含む新しい正本を返す。 */
export function commitBookAction(editor: BookEditor,
  compose: (session: RouteSession) => DecodeResult<RouteSession>): DecodeResult<BookEditor> {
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
export function commitBookDraft(editor: BookEditor, draft: MoveDraft, searchCards?: NameSearch) {
  const result = commitMoveDraft(editor.session, draft, searchCards);
  if (result.kind !== 'complete') return result;
  if (draft.choiceFork) {
    const fork = commitChoiceFork(editor, draft.choiceFork, result.session);
    if (!fork.ok) return { kind: 'refusal' as const, diagnostic: fork.diagnostic, draft,
      preview: result.preview };
    return { ...result, session: fork.value.session, editor: fork.value };
  }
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
  const previous = editor.book.revisions[branchKey(editor.ref)];
  const { book, value } = storeSession(editor.book, previous, session, derivedName);
  return bindBookEditor(book, value, session);
}

/** 入力と同じ経路・視点で着地点を記録し、兄弟の着地点を保つ。 */
export function recordBookLanding(editor: BookEditor): DecodeResult<BookEditor> {
  const recorded = recordLanding(editor.session);
  if (!recorded.ok) return recorded;
  return { ok: true, value: updateBookSession(editor, recorded.value) };
}
