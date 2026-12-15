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
    if (outcome === 'acknowledged') throw new Error('acknowledged-copy');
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
  outcome: 'saved' | SaveError, submitted?: PendingChange): StorePartition {
  if (saved.current.pending.some(change => change.id === id && change.error === 'conflict')) {
    return saved;
  }
  const next = settlePartition(saved, clientId, id, outcome, submitted);
  const { current } = next;
  if (!saved.current.pending.some(row => row.id === id)
    && !current.unresolvedIds?.includes(id)) return next;
  if (outcome !== 'conflict' && outcome !== 'saved' && submitted?.id !== id) return next;
  // 控えへの移動をまたいだ受領は、公開版を確認してから確定する。
  if (outcome === 'saved' && current.unresolvedIds?.includes(id)) return next;
  const attempts = new Map(saved.attempts);
  const count = attempts.get(id) ?? 0;
  if (outcome !== 'conflict' && outcome !== 'saved' && count > 1) {
    attempts.set(id, count - 1);
    return { ...next, attempts };
  }
  attempts.delete(id);
  const submittedIds = current.submittedIds?.filter(key => key !== id);
  const unresolvedIds = current.unresolvedIds?.filter(key => key !== id);
  const settled = { ...current.settled };
  settled[id] = outcome === 'saved' ? 'acknowledged' : outcome;
  return { ...next, attempts, current: { ...current, settled, submittedIds, unresolvedIds } };
}

function confirmReceipts(current: StoreSnapshot, accepted: Set<string>) {
  if (!accepted.size) return current.settled;
  const settled = { ...current.settled };
  for (const id of accepted) settled[id] = 'acknowledged';
  return settled;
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
  const accepted = new Set(acknowledged);
  if (refreshOnly) return refreshPartition(saved, image, accepted);
  if (checkLibrarySize(image.records)) return;
  const archived = archivePending(saved, clientId, accepted);
  if (!archived) return;
  const { conflicts, unresolvedIds } = archived;
  const next = { ...current, records: image.records, revisions: image.revisions,
    missing: image.missing, parents: image.parents, unresolvedIds, submittedIds: [], pending: [],
    settled: confirmReceipts(current, accepted),
    recoveryVersion: (current.recoveryVersion ?? 0) + 1, conflict: false, conflictKeys: [] };
  return { ...saved, conflicts, origins: new Map(),
    current: selectSnapshot(next, current.selection) };
}
