import { findUpload, hasDamage } from './publication';
import type { SaveError, StoreSnapshot } from './store';

type UnsavedReason = Exclude<SaveError, 'conflict'> | 'consent' | 'pending' | 'refresh';

/** 競合した記録のキーは、該当するデッキやルートを表示するために使う。 */
export type SaveStatus =
  | { kind: 'saving' | 'saved' | 'localOnly' | 'memoryOnly' }
  | { kind: 'conflict'; keys: readonly string[]; held?: 'damaged';
    retry?: Exclude<UnsavedReason, 'consent'> }
  | { kind: 'unsaved'; code: UnsavedReason; canRetry?: boolean };

/** 保存操作と控えのどちらも、同じ区画の変更 ID ごとの結果を参照する。 */
export function getChangeOutcome(shared: StoreSnapshot, id: string) {
  const result = shared.settled?.[id];
  if (result === 'acknowledged') return result;
  if (shared.unresolvedIds?.includes(id) || shared.submittedIds?.includes(id)) {
    return 'uncertain';
  }
  if (result) return 'rejected';
  return 'unsubmitted';
}

/** 再送は共有区画の待ち行列だけが対象で、表示中の控えは送らない。 */
export function canRetrySave(status: SaveStatus) {
  if (status.kind === 'conflict') return !!status.retry;
  if (status.kind !== 'unsaved') return false;
  return status.canRetry ?? (status.code !== 'consent' && status.code !== 'damaged');
}

// 別のタブが公開版を読み込んでも、このタブがまだ表示している変更の結果を失わない。
function inspectDisplay(shared: StoreSnapshot, displayed: StoreSnapshot) {
  const keys = new Set(shared.conflictKeys);
  if (displayed.conflict) {
    for (const key of displayed.conflictKeys) keys.add(key);
  }
  let reason: UnsavedReason | undefined;
  const pending = new Set(shared.pending.map(change => change.id));
  for (const change of displayed.pending) {
    const { id, guards } = change;
    if (pending.has(id)) continue;
    const outcome = getChangeOutcome(shared, id);
    if (outcome === 'acknowledged') continue;
    const replaced = change.entries.filter(({ key }) =>
      !guards?.includes(key) && displayed.revisions[key] === id && shared.revisions[key] !== id);
    if (!replaced.length) continue;
    const rejection = shared.settled?.[id];
    if (outcome === 'rejected' && rejection && rejection !== 'conflict'
      && rejection !== 'acknowledged') {
      reason = rejection;
    } else if (outcome === 'uncertain' && replaced.every(({ key, baseRevision }) =>
      (shared.revisions[key] ?? null) === baseRevision)) {
      reason ??= 'acknowledgement';
    } else {
      for (const { key } of replaced) keys.add(key);
    }
  }
  return { keys: [...keys], reason };
}

type Mode = 'idle' | 'automatic' | 'memoryOnly' | 'unavailable';

/** 画面の値と共有区画の送信可否を合わせ、どの操作の後も同じ基準で表示を決める。 */
export function deriveSaveState(displayed: StoreSnapshot, mode: Mode,
  shared = displayed.shared ?? displayed, sending?: string, automatic = false) {
  const enabled = shared.owner !== null && shared.consent;
  const shouldUpload = mode === 'automatic' && enabled && !displayed.refusal
    && !!findUpload(shared, false, new Set());
  function describe(): SaveStatus {
    if (mode === 'memoryOnly') return { kind: 'memoryOnly' };
    const { keys, reason } = inspectDisplay(shared, displayed);
    const upload = enabled ? findUpload(shared, true, new Set()) : undefined;
    const retry = upload && upload.error !== 'conflict' ? upload.error ?? 'pending' : undefined;
    if (keys.length || shared.conflict || displayed.conflict) {
      const status = { kind: 'conflict', keys } as const;
      if (retry) return { ...status, retry };
      if (enabled && shared.pending.some(change =>
        change.error !== 'conflict' && hasDamage(change, shared.records,
          undefined, undefined, shared.missing))) return { ...status, held: 'damaged' };
      return status;
    }
    if (shared.owner === null) return { kind: 'localOnly' };
    const inFlight = sending && shared.pending.some(change => change.id === sending
      && !shared.imagePendingIds?.includes(sending));
    const queued = automatic && enabled && findUpload(shared, false, new Set());
    if (shouldUpload || inFlight || queued) {
      return { kind: 'saving' };
    }
    if (shared.imagePendingIds?.length && !retry) {
      return { kind: 'unsaved', code: 'refresh', canRetry: false };
    }
    if (mode === 'unavailable') return { kind: 'unsaved', code: 'pending', canRetry: !!retry };
    if (retry === 'damaged') return { kind: 'unsaved', code: retry, canRetry: true };
    if (retry) return { kind: 'unsaved', code: retry };
    if (reason) return { kind: 'unsaved', code: reason, canRetry: false };
    if (!Object.keys(shared.revisions).length) return { kind: 'localOnly' };
    if (!shared.consent) return { kind: 'unsaved', code: 'consent' };
    if (shared.pending.length) return { kind: 'unsaved', code: 'damaged' };
    return { kind: 'saved' };
  }
  return { status: describe(), shouldUpload };
}
