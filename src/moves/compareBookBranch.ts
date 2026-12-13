import { branchKey, compareLandings, decodeExecutableNode, describeAttributePremise,
  routeMessages, type BranchId, type Landing } from '../core';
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
    if (!saved) return;
    if (saved.landing && !saved.stopped && findBlockedAction(book, saved) < 0) {
      return { kind: 'previous-landing' as const, ref: { id: saved.branch.id,
        revision: saved.branch.revision }, landing: saved.landing,
        evaluation: saved.landingFacts?.evaluation };
    }
    row = saved;
  }
}

function readAssumptions(book: RouteBook, row: BookRevision, blocked: number) {
  const actions = blocked < 0 ? row.actions : row.actions.slice(0, blocked);
  const assumptions = new Set<string>();
  for (const id of actions.flat()) {
    const recorded = decodeExecutableNode(book.nodes[id]?.executable);
    if (!recorded.ok) return undefined;
    for (const premise of recorded.value.premises) {
      const notes = premise.kind === 'assumeAttributes' ? describeAttributePremise(premise)
        : premise.assumptions;
      for (const note of notes) assumptions.add(note);
      if (premise.kind === 'assumeDeckIdentity') {
        assumptions.add(routeMessages['deck-identity-premise'](premise.cardName));
      }
    }
  }
  return [...assumptions];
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
  return { ref: { id: row.branch.id, revision: row.branch.revision }, name: getBookBranchName(row),
    status, landing, evaluation, recordedEvaluation: facts?.evaluation,
    previousLanding: blocked < 0 ? undefined : findPreviousLanding(book, row),
    breakdown: landing?.interruptionDetails.join('\n'), reply: getBookReply(book, row),
    usages: landing?.usages.map(labelLandingUsage),
    followUps: landing && { cards: listLandingResources(landing),
      unusedEffects: effects?.filter(effect => effect.status === 'unused-in-record'),
      provenEffects: effects?.filter(effect => effect.status === 'proven-at-window') },
    assumptions: readAssumptions(book, row, blocked),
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
    if (!previous.ok) break;
    row = previous.value;
  }
  return pinned;
}

function getDifferences(before: Landing, after: Landing) {
  const result = compareLandings(before, after);
  if (!result.ok) return result;
  const { hand, usages, negatedEffects, opponentDrawCount, ...rest } = result.value;
  const knownNegations = before.negatedEffects !== undefined && after.negatedEffects !== undefined;
  const counts = pair(before.faceDownExtraCount, after.faceDownExtraCount);
  const differences = { ...rest, negatedEffects: knownNegations ? negatedEffects : undefined,
    faceDownExtraCount: counts.before === counts.after ? undefined : counts,
    usages: { removed: usages.removed.map(labelLandingUsage),
      added: usages.added.map(labelLandingUsage) } };
  return { ok: true as const, value: { hand, differences } };
}

/** 同じ窓で同じ誘発を使った現行の応手を並べ、停止を他の枝へ一般化しない。 */
function listReplies(book: RouteBook, selected: ReturnType<typeof getBookReply>) {
  if (!selected) return [];
  return (Object.keys(book.heads) as BranchId[]).flatMap(id => {
    const row = book.revisions[branchKey({ id, revision: book.heads[id] })];
    if (!row) return [];
    const reply = getBookReply(book, row);
    if (reply?.konamiId !== selected.konamiId || reply.nodeId !== selected.nodeId
      || reply.windowId !== selected.windowId) return [];
    const { ref, name, status, evaluation, stop } = readBookOutcome(book, row);
    return [{ ref, name, status, evaluation, stop, marked: reply.marked }];
  });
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
  if (before && annotations && annotations !== baseline) {
    const details = annotations.branch.notes?.interruptionDetails
      ?? annotations.landing?.interruptionDetails;
    before.breakdown = details?.join('\n');
    before.stop = annotations.stopped && { label: goalMessages.stopped,
      reason: annotations.branch.notes?.stopReason };
  }
  const compared = before?.landing && after.landing
    && getDifferences(before.landing, after.landing);
  if (compared && !compared.ok) return compared;
  const changes = compared?.value;
  return { ok: true as const, value: {
    missingLanding: before?.landing ? undefined : { code: 'comparison-no-landing',
      reason: goalMessages['comparison-no-landing'] },
    baseline: pin, baselineChanged: baseline && head.ok
      ? !matchesBookPath(head.value, baseline.branch.tip, baseline.actions) : undefined,
    before, after,
    replies: listReplies(book, after.reply),
    goals: pair(before?.evaluation, after.evaluation),
    interruptions: pair(before?.breakdown, after.breakdown), hand: changes?.hand,
    followUps: pair(before?.followUps, after.followUps), differences: changes?.differences,
    opponentDrawCount: pair(before?.landing?.opponentDrawCount, after.landing?.opponentDrawCount),
    assumptions: pair(before?.assumptions, after.assumptions), stop: after.stop,
  } };
}
