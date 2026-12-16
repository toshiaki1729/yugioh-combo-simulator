import { matchesRecord } from '../core';
import { LocalStorageFailure } from './localFailure';
import type { OwnerJournal } from './ownerJournal';
import { findUpload } from './publication';
import type { LoadResult } from './reconcile';
import type { LibraryStore, PendingChange, SaveError, StoreOwner, StoreSnapshot } from './store';
import type { LibraryRemote } from './sync';

/** 保留した変更のうち、今回の送信で基準版をさかのぼった分を返す。 */
export function getSkippedChanges(snapshot: StoreSnapshot, change: PendingChange) {
  const before = snapshot.pending.find(row => row.id === change.id)!;
  const revisions = new Set<string>();
  if (before === change) return revisions;
  const changes = new Map(snapshot.pending.map(row => [row.id, row]));
  const adjusted = new Map(change.entries.map(row => [row.key, row.baseRevision]));
  for (const entry of before.entries) {
    let revision = entry.baseRevision;
    while (revision && revision !== adjusted.get(entry.key)) {
      revisions.add(revision);
      const parent = changes.get(revision)?.entries.find(row => row.key === entry.key);
      revision = parent?.baseRevision ?? null;
    }
  }
  return revisions;
}

/** 保留した作成の照合用の版を飛ばす前に、その作成だけが既に届いていないかを調べる。 */
export async function publishChange(remote: LibraryRemote, owner: string, snapshot: StoreSnapshot,
  change: PendingChange, isActive: () => boolean, store: LibraryStore, clientId: string,
  onStart: (snapshot: StoreSnapshot, id: string) => void, journal: OwnerJournal)
  : Promise<undefined | {
    id: string; outcome: 'saved' | SaveError; definitive?: boolean; attempt?: number;
  }> {
  const { id } = change;
  const skipped = getSkippedChanges(snapshot, change);
  async function checkSkipped() {
    if (!remote.isAcknowledged) return;
    for (const previous of skipped) {
      const received = await remote.isAcknowledged(owner, previous);
      if (received === true) return { id: previous, outcome: 'saved' } as const;
      if (!isActive()) return { id, outcome: 'expired' } as const;
      if (received !== false) return { id, outcome: received.code };
    }
  }
  const earlier = await checkSkipped();
  if (earlier) return earlier;
  // 送信開始時の例外も通信結果として扱い、端末側のトランザクションから切り離す。
  async function dispatch() {
    try {
      return await remote.publish(owner, change);
    } catch {
      return undefined;
    }
  }
  let request: ReturnType<typeof dispatch> | undefined;
  let attempt: number | undefined;
  function start(sequence?: number) {
    if (!isActive()) return;
    attempt = sequence;
    request = dispatch();
    onStart(snapshot, id);
  }
  if (store.startPublication) await store.startPublication(owner, snapshot, start, id, isActive);
  else {
    const latest = await journal.readShared();
    if (latest.pending.some(row => row.id === id) && latest.consent) start();
  }
  if (!request) return;
  const result = await request;
  if (!result) return { id, attempt, outcome: 'acknowledgement' };
  if (result.kind === 'failed') {
    const definitive = result.definitive || result.code === 'damaged';
    return { id, attempt, outcome: result.code, definitive };
  }
  // 照合直後に先行分が届いた場合は、その受領を反映してから基準版を選び直す。
  if (result.kind === 'conflict') {
    if (skipped.size && remote.isAcknowledged) {
      await store.settle(owner, clientId, id, 'conflict', change, true, attempt);
      if (!isActive()) return;
    }
    const checked = await checkSkipped();
    if (checked) return checked.id === id ? { ...checked, attempt } : checked;
    return { id, attempt, outcome: 'conflict' };
  }
  return { id, attempt, outcome: result.changeId === id ? 'saved' : 'acknowledgement' };
}

/** 送信ごとに区画を読み直し、受領待ちの控えと送信待ちの変更を区別する。 */
export async function uploadPending(store: LibraryStore, remote: LibraryRemote, owner: string,
  clientId: string, shouldRetry: boolean, active: () => boolean,
  onStart: (snapshot: StoreSnapshot, id: string) => void, journal: OwnerJournal) {
  let snapshot = await journal.readShared();
  if (shouldRetry && (snapshot.unresolvedIds?.length || snapshot.imagePendingIds?.length)
    && active()) {
    await reconcileRemote(store, owner, clientId, remote, active, true, journal);
    snapshot = await journal.readShared();
  }
  const tried = new Set<string>();
  while (active() && snapshot.consent) {
    const change = findUpload(snapshot, shouldRetry, tried);
    if (!change) break;
    const result = await publishChange(remote, owner, snapshot, change, active, store, clientId,
      onStart, journal);
    if (!result) return;
    const definitive = result.definitive;
    const submitted = (result.outcome === 'saved' || definitive) && result.id === change.id
      ? change : undefined;
    // 画面を閉じても、通信が途切れた事実を含め、結果は元の区画に残す。
    if (!active() && result.outcome === 'saved' && store.retainReceipts) {
      await store.retainReceipts(owner, [result.id]);
    } else {
      await store.settle(owner, clientId, result.id, result.outcome, submitted,
        false, result.attempt);
    }
    if (!active()) return;
    snapshot = await journal.readShared();
    if (result.outcome === 'saved' && snapshot.imagePendingIds?.includes(result.id)) {
      await reconcileRemote(store, owner, clientId, remote, active, true, journal);
      snapshot = await journal.readShared();
    }
    tried.add(result.id);
  }
}

/** 通信が途切れた変更が受領済みなら、後から参照先が削除されていても競合としない。 */
async function readWinner(store: LibraryStore, owner: StoreOwner,
  remote: LibraryRemote | undefined, isActive: () => boolean, refreshOnly: boolean,
  journal: OwnerJournal) {
  const failed = { kind: 'failed', code: 'pending' } as const;
  let base = await journal.readShared();
  if (!isActive()) return failed;
  if (owner === null) {
    if (base.conflict) return failed;
    return { kind: 'loaded', base, image: { ...base, missing: base.missing ?? [] },
      acknowledged: [] } as const;
  }
  if (!remote?.read) return failed;
  const ids = new Set([...base.pending.map(change => change.id), ...base.unresolvedIds ?? [],
    ...base.imagePendingIds ?? []]);
  const unchecked = new Set([...ids].filter(id => !base.imagePendingIds?.includes(id)));
  async function checkReceipts() {
    if (!remote?.isAcknowledged || owner === null) return;
    for (const id of unchecked) {
      const received = await remote.isAcknowledged(owner, id);
      if (received === true && store.retainReceipts) {
        // 次の照合や公開版の読み込みが止まっても、既に得た受領は失わない。
        const next = await store.retainReceipts(owner, [id], base);
        if (!next) return { kind: 'stale' } as const;
        base = next;
      }
      if (!isActive()) return failed;
      if (received === false) continue;
      if (received !== true) return received;
      unchecked.delete(id);
    }
  }
  const problem = await checkReceipts();
  if (problem) return problem;
  if (refreshOnly && unchecked.size === ids.size) {
    const image = { records: base.records, revisions: base.revisions, missing: base.missing ?? [] };
    return { kind: 'loaded', base, image, acknowledged: [] } as const;
  }
  // 読み込みをまたいで受領が増えたときだけ読み直す。繰り返すたび未確認の件数が減る。
  for (;;) {
    const count = unchecked.size;
    const result = await remote.read(owner);
    if (result.kind === 'failed') return result;
    if (!isActive()) return failed;
    const problem = await checkReceipts();
    if (problem) return problem;
    if (count !== unchecked.size) continue;
    const acknowledged = [...ids].filter(id => !unchecked.has(id));
    return { ...result, base, acknowledged };
  }
}

const MAX_RECEIPT_READS = 3;

/** 読み込み中の所有者の切り替えや、端末の保存失敗では表示を変更しない。 */
export async function reconcileRemote(store: LibraryStore, owner: StoreOwner, clientId: string,
  remote: LibraryRemote | undefined, active: () => boolean, refreshOnly: boolean,
  journal: OwnerJournal)
  : Promise<LoadResult> {
  const failed = { kind: 'failed', code: 'pending' } as const;
  try {
    if (!store.reconcile || !active()) return failed;
    for (let attempt = 0; attempt < MAX_RECEIPT_READS; attempt++) {
      const result = await readWinner(store, owner, remote, active, refreshOnly, journal);
      if (result.kind === 'stale' && refreshOnly && active()) continue;
      if (result.kind === 'stale') return failed;
      if (result.kind === 'failed') return result;
      const { base, image, acknowledged } = result;
      if (!active()) return failed;
      const next = await store.reconcile(owner, clientId, base, image, active,
        acknowledged, refreshOnly);
      if (next) journal.record(next);
      if (!active()) return failed;
      if (next?.recovery) {
        return { kind: 'loaded', snapshot: next, ...next.recovery };
      }
      // 受領を読み直す間に別のタブが編集したときだけ、新しい編集を基に照合し直す。
      if (!refreshOnly || matchesRecord(base, await journal.readShared())) return failed;
    }
    return failed;
  } catch (error) {
    if (error instanceof LocalStorageFailure) throw error;
    return failed;
  }
}
