import { branchKey, collectPathConditions, CURRENT_EVALUATOR_VERSION, getMoveLabels,
  matchesRecord, recheckRevision, refuseRecord, rejudgeBranch, type BranchRejudgment,
  type DecodeResult, type NodeId, type ReadArchive, type ResponseWindow, type RevisionStep,
} from '../core';
import { matchActionSequence } from './actionCorrespondence';
import { planDrawHolds } from '../core/route/drawCorrection';
import { reissueSubmittedResults } from './actionResultIds';
import { planActionEdit } from './actionEditPlan';
import { recordLandingFacts } from './landingRecord';
import { getComparisonReferences, retainReplyMark } from './branchAnnotations';
import { actionEditMessages } from './actionEditMessages';
import { readBookArchive } from './bookArchive';
import { getWindowReplyName } from './responsePoints';
import { projectSessionLanding } from './routeArchive';
import { openChoicePrefix } from './bookFork';
import { commitMoveDraft } from './moveDraft';
import type { MoveDraft, NameSearch } from './draftTypes';
import { getBookBranchName, type BookBranchRef, type BookEditor, type BookRevision,
  type RouteBook } from './routeBook';
import type { RouteSession } from './routeSession';

/** 盤面は保存せず、再生の成否と最初に止まった手への参照を残す。 */
export type RecordedRevisionStep = Exclude<RevisionStep, { status: 'replayed' }>
  | Omit<Extract<RevisionStep, { status: 'replayed' }>, 'state' | 'judgment'>;

/** 旧版のどの操作をどう直したかと、新版の操作に含まれる手順を保存する。 */
export interface ActionEditRecord {
  kind: 'replace' | 'insertBefore';
  source: BookBranchRef;
  target: readonly NodeId[];
  submitted: readonly NodeId[];
  steps: readonly RecordedRevisionStep[];
}

/** 正本を更新せずに、通常の入力フォームへ訂正位置の盤面を渡す。 */
export interface ActionEdit {
  kind: ActionEditRecord['kind'];
  book: RouteBook;
  ref: BookBranchRef;
  target: readonly NodeId[];
  session: RouteSession;
}

/** 入力に使う操作番号は、開いている枝の actions の添字。 */
export function startActionEdit(editor: BookEditor, index: number, kind: ActionEdit['kind']):
  DecodeResult<ActionEdit> {
  const { book, ref, session } = editor;
  const head = book.revisions[branchKey(ref)];
  const target = head?.actions[index];
  if (book.heads[ref.id] !== ref.revision || !target?.length) {
    return refuseRecord('missing-entry', ['actions', index]);
  }
  const prefix = openChoicePrefix(book, ref.id, target[0], session.catalog, session.getCard);
  if (!prefix.ok) return prefix;
  return { ok: true, value: { book, ref, kind, target, session: { ...prefix.value,
    getBaseDefinition: session.getBaseDefinition } } };
}

type EditPlan = Extract<ReturnType<typeof planActionEdit>, { ok: true }>['value'];
type NamedRef = BookBranchRef & { name: string };

/** 指定の正本にだけ適用できる訂正案。保持する分岐は改訂数に含めない。 */
export interface ActionEditPreview {
  base: RouteBook;
  result: RouteBook;
  revised: NamedRef[];
  retained: NamedRef[];
  rejudgments: { branch: BookBranchRef; result: BranchRejudgment }[];
}

function nameRevisedReply(value: BookRevision, book: RouteBook, session: RouteSession,
  steps: ReadonlyMap<NodeId, RevisionStep>): BookRevision {
  const fork = value.branch.fork;
  if (fork?.kind !== 'window') return value;
  const path = value.actions.flat();
  const index = path.indexOf(fork.nodeId);
  if (index < 0) return value;
  const reply = path[index + 1];
  const step = steps.get(reply);
  if (reply && !step) return value;
  const opener = steps.get(fork.nodeId);
  const atWindow = opener?.status === 'replayed' ? opener.state : session.state;
  const afterReply = step?.status === 'replayed' ? step.state : atWindow;
  const { derivedName, ...rest } = value;
  const name = getWindowReplyName(session, book.nodes[fork.nodeId], book.nodes[reply],
    atWindow, afterReply);
  return name ? { ...rest, derivedName: name } : rest;
}

function checkRevisedPath(edit: ActionEdit, plan: EditPlan, value: BookRevision,
  archive: ReadArchive, submitted: Set<NodeId>): DecodeResult<BookRevision> {
  value = retainReplyMark(plan.staged, value);
  const { branch } = value;
  if (!branch.tip) return refuseRecord('missing-entry', ['branches', 'tip']);
  const path = value.actions.flat().filter(id => plan.records.has(id));
  const rows = path.map(id => plan.staged.nodes[id]);
  const commit = new Set([...submitted, ...plan.sharedOrders]);
  const drawHolds = reviewBookDrawHolds(edit, plan, value, archive, submitted);
  const check = recheckRevision(archive, { ...branch, tip: branch.tip }, edit.session.state,
    rows, plan.previous, { commit, drawHolds }, edit.session.catalog);
  const nodes = { ...plan.staged.nodes };
  const steps: RecordedRevisionStep[] = [];
  for (const step of check.steps.values()) {
    if (step.status === 'failed' && commit.has(step.nodeId)) {
      return { ok: false, diagnostic: step.diagnostic };
    }
    const row = check.checked.get(step.nodeId)!;
    const saved = nodes[step.nodeId].historical;
    const replayed = step.status === 'replayed';
    let judgment = row.historical.judgment;
    if (replayed && !step.judgment) {
      const { checkedStates: previous, ...fallback } = saved.judgment;
      const { checkedStates } = judgment;
      judgment = checkedStates ? { ...fallback, checkedStates } : fallback;
    }
    nodes[step.nodeId] = { executable: row.executable, historical: { ...saved, judgment,
      operationsApplied: replayed, labels: getMoveLabels(row.executable) } };
    if (!replayed) steps.push(step);
    else steps.push({ status: step.status, nodeId: step.nodeId, previousNodeId:
      step.previousNodeId });
  }
  plan.staged = { ...plan.staged, nodes };
  value = nameRevisedReply(value, plan.staged, edit.session, check.steps);
  const editRecord = { kind: edit.kind, source: edit.ref, target: edit.target,
    submitted: [...submitted], steps };
  const previous = { id: branch.id, revision: branch.previousRevision! };
  const old = edit.book.revisions[branchKey(previous)];
  const pathNodes = value.actions.flat().map(id => nodes[id]);
  const pathConditions = collectPathConditions(pathNodes.filter(row =>
    row.historical.operationsApplied !== false).map(row => row.executable));
  if (pathConditions.length) value = { ...value, pathConditions };
  const last = check.steps.get(branch.tip);
  if (!old.landing || last?.status !== 'replayed' || last.state.chain
    || last.state.pendingTriggers.length) {
    return { ok: true, value: { ...value, edit: editRecord } };
  }
  const replay = { state: last.state, branch: { ...branch, tip: branch.tip,
    landingParent: getComparisonReferences(plan.staged, value).parent },
    path: pathNodes.map(row => row.executable) };
  const landing = projectSessionLanding(edit.session, replay, archive.index.baseline,
    old.landing.viewer);
  const landingFacts = recordLandingFacts(edit.book.goals, landing, last.state, edit.book.opening,
    edit.session.catalog, replay.path);
  return { ok: true, value: { ...value, landing, landingFacts, edit: editRecord } };
}

function reviewBookDrawHolds(edit: ActionEdit, plan: EditPlan, value: BookRevision,
  archive: ReadArchive, submitted: ReadonlySet<NodeId>) {
  const { branch, change } = value;
  if ((change.kind !== 'replace' && change.kind !== 'insertBefore') || !branch.previousRevision) {
    return;
  }
  const old = edit.book.revisions[branchKey({ id: branch.id, revision: branch.previousRevision })];
  if (!old?.branch.tip) return;
  const read = (revision: BookRevision) => revision.actions.map(group =>
    group.map(id => plan.staged.nodes[id]));
  return planDrawHolds(archive, edit.session.catalog, edit.session.state,
    { branch: { ...old.branch, tip: old.branch.tip }, actions: read(old) }, read(value),
    change.actionIndex, plan.previous, submitted, change.kind === 'insertBefore');
}

function finishReview(edit: ActionEdit, plan: EditPlan, submitted: NodeId[]):
  DecodeResult<ActionEditPreview> {
  const read = readBookArchive(plan.staged);
  if (!read.ok) return read;
  const rejudgments: ActionEditPreview['rejudgments'] = [];
  const committed = new Set(submitted);
  for (const revision of plan.revisions) {
    const { branch } = revision;
    const key = branchKey(branch);
    const checked = checkRevisedPath(edit, plan, revision, read.value, committed);
    if (!checked.ok) return checked;
    plan.staged = { ...plan.staged, revisions: { ...plan.staged.revisions,
      [key]: checked.value } };
    // 訂正時に復元した選択元を使い、判定文は訂正前の記録と比べる。
    const nodes = read.value.nodes.map(row => {
      if (!row.executable.ok) return row;
      const record = plan.staged.nodes[row.executable.value.id];
      return { ...row, executable: { ok: true as const, value: record.executable } };
    });
    const judged = rejudgeBranch({ ...read.value, nodes }, branch, edit.session.catalog);
    if (!judged.ok) return judged;
    const ref = { id: branch.id, revision: branch.revision };
    rejudgments.push({ branch: ref, result: judged.value });
  }
  const named = (value: BookRevision) => ({ id: value.branch.id, revision: value.branch.revision,
    name: getBookBranchName(value) });
  return { ok: true, value: { base: edit.book, result: plan.staged, rejudgments,
    revised: plan.revisions.map(row => named(plan.staged.revisions[branchKey(row.branch)])),
    retained: plan.retained.map(ref =>
      named(edit.book.revisions[branchKey(ref)])) } };
}

/** 完成した一操作を検査し、全枝の新しい版を一つの未公開の案として返す。 */
export function prepareActionEdit(edit: ActionEdit, session: RouteSession):
  DecodeResult<ActionEditPreview> {
  const prefix = edit.session;
  const proposed = session.nodes.slice(prefix.nodes.length);
  const submitted = proposed.map(row => row.executable.id);
  const action = session.actions.at(-1);
  if (session.actions.length !== prefix.actions.length + 1 || action?.before !== prefix.state
    || !submitted.length || !matchesRecord(action.nodeIds, submitted)
    || proposed.some((row, i) => row.executable.parentId !== (i ? submitted[i - 1]
      : prefix.nodes.at(-1)?.executable.id ?? null)
      || row.executable.versions.evaluator !== CURRENT_EVALUATOR_VERSION)) {
    return refuseRecord('node-id-mismatch', ['actions']);
  }
  if (new Set(submitted).size !== submitted.length || submitted.some(id => edit.book.nodes[id])) {
    return refuseRecord('duplicate-id', ['actions']);
  }
  const distinctResults = reissueSubmittedResults(edit.book, session, prefix, proposed);
  if (!distinctResults.ok) return distinctResults;
  const { added } = distinctResults.value;
  session = distinctResults.value.session;
  const matched = matchActionSequence(edit, added, session.state);
  if (!matched.ok) return matched;
  const originalWindows = new Map<string, ResponseWindow>();
  for (const id of edit.target) {
    const point = edit.book.nodes[id].executable.lifecycle;
    if ('opens' in point) originalWindows.set(point.opens.id, point.opens);
  }
  const plan = planActionEdit(edit, added, session, { ...matched.value, originalWindows });
  if (!plan.ok) return plan;
  return finishReview({ ...edit, session: { ...prefix, catalog: session.catalog } },
    plan.value, submitted);
}

/** 通常フォームの未回答・拒否はそのまま返し、全回答が通ったら訂正の確認に進む。 */
export function previewActionEdit(edit: ActionEdit, draft: MoveDraft, searchCards?: NameSearch) {
  const result = commitMoveDraft(edit.session, draft, searchCards);
  if (result.kind !== 'complete') return result;
  const preview = prepareActionEdit(edit, result.session);
  return preview.ok ? { kind: 'preview' as const, preview: preview.value }
    : { kind: 'refusal' as const, diagnostic: preview.diagnostic };
}

/** 確認した版に対してだけ、履歴・再確認状態・全枝の先端を同時に公開する。 */
export function publishActionEdit(book: RouteBook, preview: ActionEditPreview,
  createdAt = Date.now()): DecodeResult<RouteBook> {
  if (preview.base !== book) return { ok: false, diagnostic: { code: 'edit-preview-stale',
    path: ['heads'], reason: actionEditMessages['edit-preview-stale'] } };
  const revisions = { ...preview.result.revisions };
  for (const ref of preview.revised) {
    const key = branchKey(ref);
    revisions[key] = { ...revisions[key], createdAt };
  }
  return { ok: true, value: { ...preview.result, revisions } };
}

