import { matchesRecord } from '../core';
import type { RemoteImage } from './publication';
import { getScope } from './records';
import { refreshScopes } from './recoveryScopes';
import { getChangeOutcome } from './saveStatus';
import { selectSnapshot } from './selection';
import type {
  ConflictCopy, PendingChange, RecoveryDetails, SaveError, StorePartition, StoreSnapshot,
} from './store';
import { checkLibrarySize } from './storeChanges';
import { archiveLoss, retainReplacedRecords, settlePartition, trimOrigins } from './storeConflicts';

/** 読み直しができなかった場合は今の画面を維持する。 */
export type LoadResult = ({ kind: 'loaded'; snapshot: StoreSnapshot } & RecoveryDetails)
  | { kind: 'failed'; code: 'offline' | 'expired' | 'quota' | 'damaged' | 'pending' };

function describeItems(change: PendingChange) {
  const items = new Map<string, ConflictCopy['items'][number]>();
  for (const { key, baseRevision, value } of change.entries) {
    if (change.guards?.includes(key)) continue;
    const scope = getScope(key);
    if (scope !== key && items.has(scope)) continue;
    let operation: 'create' | 'update' | 'delete' = 'update';
    if (scope === key && value === null) operation = 'delete';
    else if (scope === key && (baseRevision === null || change.restored?.includes(key))) {
      operation = 'create';
    }
    items.set(scope, { key: scope, operation });
  }
  return [...items.values()];
}

/** 復帰後も同じ控えの一覧を取得できるよう、変更時の原文と操作を使う。 */
export function getCopies(saved: StorePartition): ConflictCopy[] {
  return Array.from(saved.conflicts, ([id, { clientId, snapshot }]) => {
    const change = snapshot.pending.find(row => row.id === id)!;
    const outcome = getChangeOutcome(saved.current, id);
    const reason = saved.current.settled?.[id];
    return { id, clientId, records: snapshot.records, items: describeItems(change),
      ...(outcome === 'rejected' && reason && reason !== 'conflict' && reason !== 'acknowledged'
        && { rejectionReason: reason }),
      awaitingReceipt: outcome === 'uncertain', outcome };
  });
}

function archivePending(saved: StorePartition, clientId: string, accepted: Set<string>) {
  let conflicts = new Map(saved.conflicts);
  const awaiting = new Set(saved.current.unresolvedIds);
  for (const id of accepted) {
    conflicts.delete(id);
    awaiting.delete(id);
  }
  for (const change of saved.current.pending) {
    const { id } = change;
    if (accepted.has(id)) continue;
    if (!conflicts.has(id)) {
      // 競合時の控えを本人が削除していた場合は作り直さない。
      if (change.error === 'conflict') continue;
      if (!saved.origins.has(id)) return;
      conflicts = archiveLoss({ ...saved, conflicts }, id, clientId);
      const { records } = conflicts.get(id)!.snapshot;
      if (change.entries.some(({ key, value }) =>
        !change.guards?.includes(key) && (records[key] ?? null) !== value)) return;
    }
    if (saved.current.submittedIds?.includes(id)) awaiting.add(id);
  }
  for (const [id, row] of conflicts) {
    if (checkLibrarySize(row.snapshot.records)) return;
    const pending = row.snapshot.pending.filter(change => change.id === id);
    const snapshot = { ...row.snapshot, pending };
    conflicts.set(id, { clientId: row.clientId, order: row.order, detached: true, snapshot });
  }
  return { conflicts, unresolvedIds: [...awaiting] };
}

/** 書き出しは読み取った区画の原文から作り、送信待ちの変更を動かさない。 */
export function getPendingCopies(saved: StorePartition) {
  if (saved.current.owner === null) return [];
  const archived = archivePending(saved, '', new Set());
  if (!archived) throw new Error('pending-export-unavailable');
  const ids = new Set(saved.current.pending.map(change => change.id));
  return getCopies({ ...saved, conflicts: archived.conflicts }).filter(row => ids.has(row.id));
}

/** 控えに移した後の拒否も記録する。受領時は公開版を読み直すまで照合を続ける。 */
export function settlePublication(saved: StorePartition, clientId: string, id: string,
  outcome: 'saved' | SaveError, submitted?: PendingChange, shouldReconsider = false,
  attempt?: number): StorePartition {
  if (saved.current.settled?.[id] === 'acknowledged'
    || saved.current.pending.some(change => change.id === id && change.error === 'conflict')) {
    return saved;
  }
  const history = saved.attempts?.get(id);
  const isDefinitive = outcome === 'conflict' || submitted?.id === id;
  // 先行分の照合失敗には送信番号がない。他の画面が送った試行はそのまま残す。
  const order = attempt ?? (isDefinitive ? history?.waiting.at(-1) : undefined);
  const isWaiting = order !== undefined && history?.waiting.includes(order);
  if (attempt !== undefined && !isWaiting && submitted && outcome !== 'saved') return saved;
  // 別のタブの再送結果が先に確定しても、古い試行の受領可否だけは反映する。
  const latest = history?.latest;
  const isOlder = latest && order !== undefined && order < latest.attempt;
  const reason = isOlder && outcome !== 'saved' && outcome !== 'conflict' ? latest.reason : outcome;
  // 先行分の受領を調べ直すときは、今回の試行だけを閉じて再送の可否は保留する。
  const next = shouldReconsider ? saved : settlePartition(saved, clientId, id, reason, submitted);
  const { current } = next;
  if (!saved.current.pending.some(row => row.id === id)
    && !current.unresolvedIds?.includes(id)) return next;
  if (!isWaiting && !isDefinitive && outcome !== 'saved') return next;
  // 控えへの移動をまたいだ受領は、公開版を取りに行く前に記録する。
  if (outcome === 'saved' && current.unresolvedIds?.includes(id)) return retainReceipts(next, [id]);
  const attempts = new Map(saved.attempts);
  if (history && order !== undefined && outcome !== 'saved'
    && (shouldReconsider || outcome !== 'conflict')) {
    const waiting = history.waiting.filter(value => value !== order);
    const hasUncertain = history.hasUncertain || !isDefinitive;
    if (waiting.length || hasUncertain) {
      const failure = isOlder || shouldReconsider ? latest : { attempt: order, reason: outcome };
      attempts.set(id, { waiting, hasUncertain, latest: failure });
      // 再照合中に残りの送信が取り消されても、先に届いた拒否を未送信に戻さない。
      if (shouldReconsider) {
        const settled = { ...current.settled, [id]: outcome };
        return { ...next, attempts, current: { ...current, settled } };
      }
      return { ...next, attempts };
    }
  }
  attempts.delete(id);
  const submittedIds = current.submittedIds?.filter(key => key !== id);
  const unresolvedIds = current.unresolvedIds?.filter(key => key !== id);
  const settled = { ...current.settled };
  settled[id] = reason === 'saved' ? 'acknowledged' : reason;
  return { ...next, attempts, current: { ...current, settled, submittedIds, unresolvedIds } };
}

function confirmReceipts(current: StoreSnapshot, accepted: Set<string>) {
  if (!accepted.size) return current.settled;
  const settled = { ...current.settled };
  for (const id of accepted) settled[id] = 'acknowledged';
  return settled;
}

/** 受領の事実と公開版の読み込みは別に扱う。読み込み失敗時は待ち行列や控えを動かさない。 */
export function retainReceipts(saved: StorePartition, ids: readonly string[]) {
  const { current } = saved;
  const accepted = new Set(ids.filter(id => current.settled?.[id] !== 'acknowledged'
    && (current.unresolvedIds?.includes(id) || current.pending.some(row => row.id === id))));
  if (!accepted.size) return saved;
  const attempts = new Map(saved.attempts);
  for (const id of accepted) attempts.delete(id);
  const imagePendingIds = [...current.imagePendingIds ?? [], ...accepted];
  const unresolvedIds = current.unresolvedIds?.filter(id => !accepted.has(id));
  const submittedIds = current.submittedIds?.filter(id => !accepted.has(id));
  const settled = confirmReceipts(current, accepted);
  return { ...saved, attempts, current: { ...current, settled, imagePendingIds,
    unresolvedIds, submittedIds } };
}

function refreshPartition(saved: StorePartition, image: RemoteImage, accepted: Set<string>) {
  if (!accepted.size) return saved;
  const { current } = saved;
  const conflicts = new Map(saved.conflicts);
  for (const id of accepted) conflicts.delete(id);
  const unresolvedIds = current.unresolvedIds?.filter(id => !accepted.has(id));
  const submittedIds = current.submittedIds?.filter(id => !accepted.has(id));
  const pending = current.pending.filter(change => !accepted.has(change.id));
  const working = refreshScopes(current, image, pending);
  if (checkLibrarySize(working.records)) return;
  const origins = new Map(saved.origins);
  trimOrigins(origins, pending);
  retainReplacedRecords(origins, current, working.records);
  const lost = pending.filter(change => change.error === 'conflict');
  const conflictKeys = lost.flatMap(change => change.entries
    .filter(row => !change.guards?.includes(row.key)).map(row => row.key));
  const next = { ...current, ...working, pending, submittedIds, unresolvedIds,
    imagePendingIds: current.imagePendingIds?.filter(id => !accepted.has(id)),
    settled: confirmReceipts(current, accepted),
    conflict: lost.length > 0, conflictKeys };
  return { ...saved, conflicts, origins, current: selectSnapshot(next, current.selection) };
}

/** 受領確認では未送信分を動かさず、明示的な読み込みでだけ全タブの控えを切り離す。 */
export function reconcilePartition(saved: StorePartition, clientId: string, base: StoreSnapshot,
  image: RemoteImage, acknowledged: readonly string[] = [], refreshOnly = false)
  : StorePartition | undefined {
  const { current } = saved;
  if (!matchesRecord(base, current)) return;
  if (current.owner === null) {
    if (refreshOnly) return saved;
    const conflicts = new Map(saved.conflicts);
    for (const [id, row] of conflicts) {
      if (row.clientId === clientId) conflicts.set(id, { ...row, detached: true });
    }
    return { ...saved, conflicts };
  }
  const accepted = new Set([...acknowledged, ...current.imagePendingIds ?? []]);
  if (refreshOnly) return refreshPartition(saved, image, accepted);
  if (checkLibrarySize(image.records)) return;
  const archived = archivePending(saved, clientId, accepted);
  if (!archived) return;
  const { conflicts, unresolvedIds } = archived;
  const next = { ...current, records: image.records, revisions: image.revisions,
    editRevisions: image.editRevisions, imagePendingIds: undefined,
    missing: image.missing, parents: image.parents, unresolvedIds, submittedIds: [], pending: [],
    settled: confirmReceipts(current, accepted),
    recoveryVersion: (current.recoveryVersion ?? 0) + 1, conflict: false, conflictKeys: [] };
  return { ...saved, conflicts, origins: new Map(),
    current: selectSnapshot(next, current.selection) };
}
