import { checkDeletionAdmission } from './deletion';
import { getClientSnapshot } from './conflictView';
import type { LibraryItem } from './operations';
import { getScope, type LibraryRecords } from './records';
import { selectSnapshot } from './selection';
import { changedKeys, checkLibrarySize, commitSnapshot, settleSnapshot } from './storeChanges';
import type {
  ChangeOrigin, LibrarySelection, PendingChange, SaveError, StorePartition, StoreSnapshot,
} from './store';

export { getClientSnapshot };

function applyEntry(records: Map<string, string>, key: string, value: string | null) {
  if (value === null) records.delete(key);
  else records.set(key, value);
}

/** 控えにしか残っていない枝は、共有区画とは別にこのタブから読める記録と照合する。 */
export function selectPartition(saved: StorePartition, clientId: string,
  selection: LibrarySelection): StorePartition {
  const selected = selectSnapshot(getClientSnapshot(saved, clientId), selection);
  if (!selected.isLocalConflict) return { ...saved, current: selected };
  const conflicts = new Map(saved.conflicts);
  for (const [id, row] of conflicts) {
    if (row.detached || row.clientId !== clientId) continue;
    const snapshot = { ...row.snapshot, selection: selected.selection,
      selectionProblem: selected.selectionProblem };
    conflicts.set(id, { ...row, snapshot });
  }
  return { ...saved, conflicts };
}

function applyIndependentEdits(previous: Pick<StoreSnapshot, 'records' | 'revisions'>,
  changed: Iterable<string>, next: StoreSnapshot) {
  const records = { ...previous.records };
  const revisions = { ...previous.revisions };
  for (const key of changed) {
    if (Object.hasOwn(next.records, key)) records[key] = next.records[key];
    else delete records[key];
    revisions[key] = next.revisions[key];
  }
  return { records, revisions };
}

// 新しい控えを削除しても、古い控えの表示からこのタブで受け付けた編集が消えないようにする。
function updateBoundedViews(saved: StorePartition, clientId: string, latest: string,
  base: StoreSnapshot, next: StoreSnapshot) {
  const conflicts = new Map(saved.conflicts);
  const changed = changedKeys(saved.current.revisions, next.revisions);
  for (const [id, row] of conflicts) {
    if (row.detached || row.clientId !== clientId) continue;
    const previous = id === latest ? base : row.boundedView ?? row.snapshot;
    const boundedView = applyIndependentEdits(previous, changed, next);
    const refusal = checkLibrarySize(boundedView.records);
    if (refusal) return { refusal };
    conflicts.set(id, { ...row, boundedView });
  }
  return { conflicts };
}

/** 変更先が競合と無関係なら、競合を持つタブからも共有区画に保存する。 */
export function commitPartition(saved: StorePartition, clientId: string, base: StoreSnapshot,
  records: LibraryRecords, selection: LibrarySelection, id: string,
  confirmedDeletion?: LibraryItem): StorePartition {
  const { current } = saved;
  if (current.owner === base.owner && current.pending.some(change => change.id === id)) {
    return saved;
  }
  const refusal = checkDeletionAdmission(saved, base, records, confirmedDeletion);
  if (refusal) return { ...saved, current: { ...current, refusal } };
  const latest = [...saved.conflicts].reverse().find(([, row]) =>
    row.clientId === clientId && !row.detached);
  // 画面の保存結果を返した後に、先の送信が競合と判明することがある。
  const visible = latest ? getClientSnapshot(saved, clientId) : base;
  const source = latest ? { ...base, isLocalConflict: true as const,
    conflictKeys: visible.conflictKeys } : base;
  const next = commitSnapshot(current, source, records, selection, id, confirmedDeletion);
  if (next === current || saved.conflicts.has(id)) return saved;
  if (next.refusal) return { ...saved, current: next };
  const order = (saved.order ?? 0) + 1;
  if (next.isLocalConflict) {
    const conflicts = new Map(saved.conflicts);
    conflicts.set(id, { clientId, snapshot: next, order });
    return selectPartition({ ...saved, order, conflicts }, clientId, selection);
  }
  // 応答待ちの間に別の変更が入っても、競合した時点の内容を書き出せるようにする。
  const origins = new Map(saved.origins);
  if (next.owner !== null) {
    for (const change of next.pending.slice(current.pending.length)) {
      const before = new Map<string, string | null>();
      const beforeRevisions = new Map<string, string | null>();
      for (const { key, baseRevision } of change.entries) {
        before.set(key, current.records[key] ?? null);
        beforeRevisions.set(key, baseRevision);
      }
      origins.set(change.id, { clientId, changeId: id, before, beforeRevisions, order });
    }
  }
  const merged = { ...saved, order, current: selectSnapshot(next, selection), origins };
  if (!latest) return merged;
  // 共有区画との合成が上限を超えるときも、このタブで受け付けた編集を表示する。
  // 書き出せる競合当時の控えとは別に、直近の入力とその版を残す。
  const updated = updateBoundedViews({ ...saved, conflicts: merged.conflicts }, clientId,
    latest[0], base, next);
  if (updated.refusal) return { ...saved, current: { ...current, refusal: updated.refusal } };
  return selectPartition({ ...merged, conflicts: updated.conflicts }, clientId, selection);
}

/** 公開版で別の記録も更新されると、競合当時の原文を再現できなくなるため差分を残す。 */
export function retainReplacedRecords(origins: Map<string, ChangeOrigin>, current: StoreSnapshot,
  records: LibraryRecords) {
  const latest = [...origins].at(-1);
  if (!latest) return;
  const [id, origin] = latest;
  const replaced = new Map(origin.replaced);
  for (const key of changedKeys(current.records, records)) {
    if (replaced.has(key)) continue;
    replaced.set(key, {
      value: current.records[key] ?? null, revision: current.revisions[key] ?? null,
    });
  }
  if (replaced.size) origins.set(id, { ...origin, replaced });
}

function getEditedScopes(change: PendingChange) {
  return change.entries.filter(row => !change.guards?.includes(row.key))
    .map(row => getScope(row.key));
}

/** 遅れて届いた拒否でも、元の変更の順番と各時点の原文を復元する。 */
export function archiveLoss(saved: StorePartition, id: string, clientId: string) {
  const { origins, current } = saved;
  const failed = current.pending.find(change => change.id === id)!;
  const records = new Map(Object.entries(current.records));
  const revisions = new Map(Object.entries(current.revisions));
  const source = origins.get(id);
  const scopes = new Set(getEditedScopes(failed));
  const independent = new Set<string>();
  for (const [later, origin] of [...origins].reverse()) {
    for (const [key, prior] of origin.replaced ?? []) {
      applyEntry(records, key, prior.value);
      applyEntry(revisions, key, prior.revision);
    }
    if (origin.changeId === source?.changeId) break;
    for (const [key, value] of origin.before) {
      if (source?.clientId === origin.clientId && current.revisions[key] === later
        && !scopes.has(getScope(key))) independent.add(key);
      applyEntry(records, key, value);
      applyEntry(revisions, key, origin.beforeRevisions?.get(key) ?? null);
    }
  }
  for (const { key } of failed.entries) revisions.set(key, id);
  const snapshot = { ...current, records: Object.fromEntries(records),
    revisions: Object.fromEntries(revisions) };
  const conflicts = new Map(saved.conflicts);
  const row = { clientId: source?.clientId ?? clientId, snapshot, order: source?.order };
  if (!independent.size) conflicts.set(id, row);
  else {
    // 競合判明前の独立した編集も表示に残す。両方が収まらなければ原文は控えから開く。
    const boundedView = applyIndependentEdits(snapshot, independent, current);
    if (checkLibrarySize(boundedView.records)) conflicts.set(id, { ...row, detached: true });
    else conflicts.set(id, { ...row, boundedView });
  }
  return new Map([...conflicts].sort(([, left], [, right]) =>
    (left.order ?? 0) - (right.order ?? 0)));
}

function retainLaterEdits(saved: StorePartition, clientId: string, id: string) {
  let current = saved.current;
  let conflicts = archiveLoss(saved, id, clientId);
  const source = saved.origins.get(id)?.clientId ?? clientId;
  const start = current.pending.findIndex(change => change.id === id);
  const keys = new Set(getEditedScopes(current.pending[start]));
  for (const later of current.pending.slice(start + 1)) {
    if (saved.origins.get(later.id)?.clientId !== source) continue;
    const scopes = getEditedScopes(later);
    if (!scopes.some(key => keys.has(key))) continue;
    current = settleSnapshot(current, later.id, 'conflict');
    conflicts = archiveLoss({ ...saved, conflicts, current }, later.id, source);
    for (const key of scopes) keys.add(key);
  }
  return { current, conflicts };
}

/** 最古の未確定分まで巻き戻すのに必要な変更だけを残す。 */
export function trimOrigins(origins: Map<string, ChangeOrigin>, changes: readonly PendingChange[]) {
  const pending = new Set(changes.filter(row => row.error !== 'conflict').map(row => row.id));
  for (const key of origins.keys()) {
    if (pending.has(key)) break;
    origins.delete(key);
  }
}

/** 送信したタブとは別のタブが再送した場合も、変更を作ったタブの控えにする。 */
export function settlePartition(saved: StorePartition, clientId: string, id: string,
  outcome: 'saved' | SaveError, submitted?: PendingChange): StorePartition {
  let current = settleSnapshot(saved.current, id, outcome, submitted);
  if (current === saved.current) return saved;
  let conflicts = saved.conflicts;
  const origins = new Map(saved.origins);
  if (outcome === 'conflict') {
    ({ current, conflicts } = retainLaterEdits({ ...saved, current }, clientId, id));
  }
  trimOrigins(origins, current.pending);
  return { ...saved, current, conflicts, origins };
}
