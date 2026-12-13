import { branchKey, compareLandings, matchesRecord, type BaselineReference, type BranchId,
  type Landing } from '../core';
import { listAvailability, readComparisonPath, type Availability } from './comparisonPath';
import { getComparisonReferences, getBookReply, hasLandingAnnotation } from './branchAnnotations';
import { findBlockedAction } from './bookHistory';
import { evaluateGoals } from './evaluateGoals';
import { goalMessages } from './goalMessages';
import { labelLandingUsage, listLandingResources } from './landingRecord';
import { BASELINE_BRANCH_ID, getBookBranchName, getBookRevision, matchesBookPath,
  type BookBranchRef, type BookRevision, type RouteBook } from './routeBook';
import { readGoalRevision } from './routeGoals';

function findPreviousLanding(book: RouteBook, row: BookRevision) {
  const seen = new Set<string>();
  while (!seen.has(branchKey(row.branch))) {
    seen.add(branchKey(row.branch));
    const { id, previousRevision } = row.branch;
    const ref = row.change.kind === 'restore' ? row.change.source
      : { id, revision: previousRevision };
    if (!ref.revision) return;
    const saved = book.revisions[branchKey({ id: ref.id, revision: ref.revision })];
    if (!saved) return null;
    if (saved.landing && !saved.stopped && findBlockedAction(book, saved) < 0) {
      const { usages, restrictionSources } = readComparisonPath(book, saved, -1, saved.landing);
      return { kind: 'previous-landing' as const, usages, restrictionSources,
        ref: { id: saved.branch.id, revision: saved.branch.revision }, landing: saved.landing,
        evaluation: saved.landingFacts?.evaluation };
    }
    row = saved;
  }
  return null;
}

function describeComparisonProblem(code: 'comparison-incomplete' | 'comparison-revision-unavailable'
  | 'comparison-number-unavailable' | 'comparison-no-landing') {
  return { code, reason: goalMessages[code] };
}

// 版の一覧を開けないときも、固定した版から初版までたどれるなら番号が分かる。
function readComparedRevision(book: RouteBook, ref: BaselineReference, pinned?: BookRevision) {
  const role: 'baseline' | 'parent' = ref.id === BASELINE_BRANCH_ID ? 'baseline' : 'parent';
  if (!pinned) {
    return { ref, role, diagnostic: describeComparisonProblem('comparison-revision-unavailable') };
  }
  const branchName = getBookBranchName(pinned);
  let row: BookRevision | undefined = pinned;
  const visited = new Set<string>();
  while (row && !visited.has(row.branch.revision)) {
    visited.add(row.branch.revision);
    const revision: string | undefined = row.branch.previousRevision;
    if (!revision) return { ref, role, branchName, ordinal: visited.size,
      name: goalMessages.revisionName(visited.size) };
    row = book.revisions[branchKey({ id: ref.id, revision })];
  }
  return { ref, role, branchName,
    diagnostic: describeComparisonProblem('comparison-number-unavailable') };
}

function previousAvailability(previous: ReturnType<typeof findPreviousLanding>): Availability {
  if (previous === null) return 'unavailable';
  return previous ? 'derived' : 'absent';
}

/** 編集中、停止、要確認、着地を区別し、旧版の着地点を現在の結果から分ける。 */
export function readBookOutcome(book: RouteBook, row: BookRevision,
  goals = readGoalRevision(book.goals)) {
  const blocked = findBlockedAction(book, row);
  let status: 'editing' | 'stopped' | 'blocked' | 'landed' = 'editing';
  if (blocked >= 0) status = 'blocked';
  else if (row.stopped) status = 'stopped';
  else if (row.landing) status = 'landed';
  const facts = status === 'landed' ? row.landingFacts : undefined;
  const landing = status === 'landed' && row.landing
    ? { ...row.landing, knowledge: facts?.knowledge } : undefined;
  const evaluation = landing && goals && evaluateGoals(goals, landing);
  const effects = facts?.effects;
  const previous = blocked < 0 ? undefined : findPreviousLanding(book, row);
  const path = readComparisonPath(book, row, blocked, landing);
  const reply = getBookReply(book, row);
  const availability: Record<'breakdown' | 'stop' | 'landing' | 'previousLanding' | 'reply',
    Availability> = {
    breakdown: landing ? 'recorded' : 'unavailable',
    stop: row.stopped ? 'recorded' : 'absent',
    landing: landing ? 'recorded' : 'absent',
    previousLanding: previousAvailability(previous),
    reply: reply ? 'derived' : 'absent',
  };
  if (row.branch.fork?.kind === 'window') {
    const ids = row.actions.flat();
    const response = ids[ids.indexOf(row.branch.fork.nodeId) + 1];
    if (response && !book.nodes[response]) availability.reply = reply ? 'recorded' : 'unavailable';
  }
  return { ref: { id: row.branch.id, revision: row.branch.revision }, name: getBookBranchName(row),
    status, landing, evaluation, recordedEvaluation: facts?.evaluation,
    previousLanding: previous ?? undefined, reply,
    breakdown: landing?.interruptionDetails.join('\n'),
    ...path, availability: { ...path.availability, ...availability },
    followUps: landing && { cards: listLandingResources(landing),
      unusedEffects: effects?.filter(effect => effect.status === 'unused-in-record'),
      provenEffects: effects?.filter(effect => effect.status === 'proven-at-window') },
    stop: row.stopped && { label: goalMessages.stopped, reason: row.branch.notes?.stopReason } };
}

function pair<T>(before: T | undefined, after: T | undefined) {
  return { before, after };
}

function getBaselineAnnotations(book: RouteBook, head: BookRevision, pinned: BookRevision) {
  let row = head;
  const seen = new Set<string>();
  while (!seen.has(row.branch.revision)) {
    const { id, revision, previousRevision } = row.branch;
    // 同じ経路に戻っただけの空欄は、そこで明示的に記録・復元された注記を消さない。
    if (matchesBookPath(row, pinned.branch.tip, pinned.actions)
      && (hasLandingAnnotation(row) || row.change.kind === 'restore'
        || row.change.kind === 'revision' || row === pinned)) return row;
    if (!previousRevision) break;
    seen.add(revision);
    const previous = getBookRevision(book, { id, revision: previousRevision });
    if (!previous.ok) return;
    row = previous.value;
  }
  if (!book.damage) return pinned;
}

type Outcome = ReturnType<typeof readBookOutcome>;

function getDifferences(before: Landing, after: Landing,
  beforeUsages: Outcome['usages'], afterUsages: Outcome['usages']) {
  const result = compareLandings(before, after);
  if (!result.ok) return result;
  const { hand, usages, negatedEffects, opponentDrawCount, ...rest } = result.value;
  const knownNegations = before.negatedEffects !== undefined && after.negatedEffects !== undefined;
  const counts = pair(before.faceDownExtraCount, after.faceDownExtraCount);
  function labelUsage(usage: Landing['usages'][number], side: Outcome['usages']) {
    const match = side?.find(row => row.turn === usage.turn
      && matchesRecord(row.subject, usage.subject));
    return { ...labelLandingUsage(usage), effect: match?.effect,
      effectAvailability: match?.effectAvailability ?? 'unavailable' as const };
  }
  const differences = { ...rest, negatedEffects: knownNegations ? negatedEffects : undefined,
    faceDownExtraCount: counts.before === counts.after ? undefined : counts,
    usages: {
      removed: usages.removed.map(item => labelUsage(item, beforeUsages)),
      added: usages.added.map(item => labelUsage(item, afterUsages)),
    } };
  return { ok: true as const, value: { hand, differences } };
}

/** 同じ窓で同じ誘発を使った現行の応手。記録に欠けがあるときは、確認できた応手だけを並べる。 */
function listReplies(book: RouteBook, after: Outcome) {
  const selected = after.reply;
  if (!selected) {
    return { replies: [],
      availability: listAvailability(0, after.availability.reply === 'unavailable', 'derived') };
  }
  let hasGap = book.damage?.hasMissingBranchHeads ?? false;
  const replies = (Object.keys(book.heads) as BranchId[]).flatMap(id => {
    const row = book.revisions[branchKey({ id, revision: book.heads[id] })];
    if (!row) {
      if (id !== BASELINE_BRANCH_ID) hasGap = true;
      return [];
    }
    const fork = row.branch.fork;
    if (fork?.kind !== 'window' || fork.nodeId !== selected.nodeId
      || fork.windowId !== selected.windowId) return [];
    const { ref, name, status, evaluation, stop, reply, availability } = readBookOutcome(book, row);
    if (availability.reply === 'unavailable') hasGap = true;
    if (reply?.konamiId !== selected.konamiId) return [];
    return [{ ref, name, status, evaluation, stop, marked: reply.marked }];
  });
  return { replies, availability: listAvailability(replies.length, hasGap, 'derived') };
}

// 固定した着地点の注記と、同じ経路で後から更新された注記を区別する。
function applyAnnotations(before: Outcome, source?: BookRevision) {
  if (!source) {
    before.breakdown = undefined;
    before.stop = undefined;
    before.availability.breakdown = 'unavailable';
    before.availability.stop = 'unavailable';
    return;
  }
  const details = source.branch.notes?.interruptionDetails ?? source.landing?.interruptionDetails;
  before.breakdown = details?.join('\n');
  before.stop = source.stopped && { label: goalMessages.stopped,
    reason: source.branch.notes?.stopReason };
  before.availability.breakdown = details ? 'derived' : 'unavailable';
  before.availability.stop = source.stopped ? 'derived' : 'absent';
}

/** 分岐の着地時に固定した無誘発ルートか分岐元の版と、画面の項目順に比べる。 */
export function compareBookBranch(book: RouteBook, target: BranchId | BookBranchRef,
  against: 'baseline' | 'parent' = 'baseline') {
  const selected = getBookRevision(book, target);
  if (!selected.ok) return selected;
  const row = selected.value;
  const after = readBookOutcome(book, row);
  const source = against === 'parent' && row.parent ? row.parent.id : BASELINE_BRANCH_ID;
  const pins = getComparisonReferences(book, row);
  const pin = source === BASELINE_BRANCH_ID ? pins.baseline : pins.parent;
  const saved = pin && getBookRevision(book, pin);
  const baseline = saved?.ok && pin?.id === source
    && saved.value.branch.tip === pin.tip ? saved.value : undefined;
  const head = getBookRevision(book, source);
  const annotations = baseline && head.ok ? getBaselineAnnotations(book, head.value, baseline)
    : undefined;
  const before = baseline && readBookOutcome(book, baseline);
  if (before && annotations !== baseline) applyAnnotations(before, annotations);
  const compared = before?.landing && after.landing
    && getDifferences(before.landing, after.landing, before.usages, after.usages);
  if (compared && !compared.ok) return compared;
  const changes = compared?.value;
  const comparedRevision = pin && readComparedRevision(book, pin, baseline);
  const unavailable = !baseline && (pin || !head.ok)
    ? describeComparisonProblem('comparison-revision-unavailable') : undefined;
  const incomplete = book.damage ? describeComparisonProblem('comparison-incomplete') : undefined;
  let reference: Availability = unavailable ? 'unavailable' : 'absent';
  if (pin) reference = row.landing || row.stopped ? 'recorded' : 'derived';
  const replies = listReplies(book, after);
  const availability: Record<'reference' | 'differences' | 'baselineChanged' | 'replies',
    Availability> = {
    replies: replies.availability,
    reference, differences: changes ? 'derived' : 'unavailable',
    baselineChanged: baseline && head.ok ? 'derived' : 'unavailable',
  };
  return { ok: true as const, value: {
    comparedRevision, incomplete, availability,
    missingLanding: before?.landing ? undefined : unavailable
      ?? describeComparisonProblem('comparison-no-landing'),
    baseline: pin, baselineChanged: baseline && head.ok
      ? !matchesBookPath(head.value, baseline.branch.tip, baseline.actions) : undefined,
    before, after, replies: replies.replies,
    goals: pair(before?.evaluation, after.evaluation),
    interruptions: pair(before?.breakdown, after.breakdown), hand: changes?.hand,
    followUps: pair(before?.followUps, after.followUps), differences: changes?.differences,
    opponentDrawCount: pair(before?.landing?.opponentDrawCount, after.landing?.opponentDrawCount),
    assumptions: pair(before?.assumptions, after.assumptions), stop: after.stop,
  } };
}
