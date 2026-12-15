import { matchesRecord } from '../core';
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
  change: PendingChange, isActive: () => boolean, store: LibraryStore): Promise<undefined | {
    id: string; outcome: 'saved' | SaveError; definitive?: boolean;
  }> {
  const { id } = change;
  const skipped = getSkippedChanges(snapshot, change);
  async function checkSkipped() {
    if (!remote.isAcknowledged) return;
    for (const previous of skipped) {
      const received = await remote.isAcknowledged(owner, previous);
      if (!isActive()) return { id, outcome: 'expired' } as const;
      if (received === true) return { id: previous, outcome: 'saved' } as const;
      if (received !== false) return { id, outcome: received.code };
    }
  }
  const earlier = await checkSkipped();
  if (earlier) return earlier;
  let request: ReturnType<LibraryRemote['publish']> | undefined;
  function start() {
    if (isActive()) request = remote.publish(owner, change);
  }
  if (store.startPublication) await store.startPublication(owner, snapshot, start, id, isActive);
  else {
    const latest = await store.readShared(owner);
    if (latest.pending.some(row => row.id === id) && latest.consent) start();
  }
  if (!request) return;
  const result = await request;
  if (result.kind === 'failed') {
    return { id, outcome: result.code, definitive: result.definitive || result.code === 'damaged' };
  }
  // 照合直後に先行分が届いた場合は、その受領を反映してから基準版を選び直す。
  if (result.kind === 'conflict') {
    return await checkSkipped() ?? { id, outcome: 'conflict' };
  }
  return { id, outcome: result.changeId === id ? 'saved' : 'acknowledgement' };
}

/** 送信ごとに区画を読み直し、受領待ちの控えと送信待ちの変更を区別する。 */
export async function uploadPending(store: LibraryStore, remote: LibraryRemote, owner: string,
  clientId: string, shouldRetry: boolean, active: () => boolean,
  onStart: (snapshot: StoreSnapshot) => void) {
  let snapshot = await store.readShared(owner);
  if (shouldRetry && snapshot.unresolvedIds?.length && active()) {
    await reconcileRemote(store, owner, clientId, remote, active, true);
    snapshot = await store.readShared(owner);
  }
  const tried = new Set<string>();
  while (active() && snapshot.consent) {
    const change = findUpload(snapshot, shouldRetry, tried);
    if (!change) break;
    onStart(snapshot);
    const result = await publishChange(remote, owner, snapshot, change, active, store);
    if (!result) return;
    const preflight = result.definitive;
    const submitted = (result.outcome === 'saved' || preflight) && result.id === change.id
      ? change : undefined;
    if (!active()) {
      // 元の所有者の控えに拒否だけは反映する。切り替え先には通知せず、再送もしない。
      if (result.outcome === 'conflict' || preflight) {
        await store.settle(owner, clientId, result.id, result.outcome, submitted);
      }
      return;
    }
    await store.settle(owner, clientId, result.id, result.outcome, submitted);
    snapshot = await store.readShared(owner);
    if (result.outcome === 'saved' && snapshot.unresolvedIds?.includes(result.id)) {
      await reconcileRemote(store, owner, clientId, remote, active, true, result.id);
      snapshot = await store.readShared(owner);
    }
    tried.add(result.id);
  }
}

/** 通信が途切れた変更が受領済みなら、後から参照先が削除されていても競合としない。 */
async function readWinner(store: LibraryStore, owner: StoreOwner,
  remote: LibraryRemote | undefined, isActive: () => boolean, refreshOnly: boolean,
  confirmed?: string) {
  const failed = { kind: 'failed', code: 'pending' } as const;
  const base = await store.readShared(owner);
  if (!isActive()) return failed;
  if (owner === null) {
    if (base.conflict) return failed;
    return { kind: 'loaded', base, image: { ...base, missing: base.missing ?? [] },
      acknowledged: [] } as const;
  }
  if (!remote?.read) return failed;
  const ids = [...base.pending.map(change => change.id), ...base.unresolvedIds ?? []];
  const unchecked = new Set(ids);
  if (confirmed !== undefined) unchecked.delete(confirmed);
  async function checkReceipts() {
    if (!remote?.isAcknowledged || owner === null) return;
    for (const id of unchecked) {
      const received = await remote.isAcknowledged(owner, id);
      if (!isActive()) return failed;
      if (received === false) continue;
      if (received !== true) return received;
      unchecked.delete(id);
    }
  }
  const problem = await checkReceipts();
  if (problem) return problem;
  if (refreshOnly && unchecked.size === ids.length) {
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
    const acknowledged = ids.filter(id => !unchecked.has(id));
    return { ...result, base, acknowledged };
  }
}

const MAX_RECEIPT_READS = 3;

/** 読み込み中の所有者の切り替えや、端末の保存失敗では表示を変更しない。 */
export async function reconcileRemote(store: LibraryStore, owner: StoreOwner, clientId: string,
  remote: LibraryRemote | undefined, active: () => boolean, refreshOnly: boolean,
  confirmed?: string): Promise<LoadResult> {
  const failed = { kind: 'failed', code: 'pending' } as const;
  if (!store.reconcile || !active()) return failed;
  try {
    for (let attempt = 0; attempt < MAX_RECEIPT_READS; attempt++) {
      const result = await readWinner(store, owner, remote, active, refreshOnly, confirmed);
      if (result.kind === 'failed') return result;
      const { base, image, acknowledged } = result;
      if (!active()) return failed;
      const next = await store.reconcile(owner, clientId, base, image, active,
        acknowledged, refreshOnly);
      if (!active()) return failed;
      if (next?.recovery) {
        const { recovery, ...snapshot } = next;
        return { kind: 'loaded', snapshot, ...recovery };
      }
      // 受領を読み直す間に別のタブが編集したときだけ、新しい編集を基に照合し直す。
      if (!refreshOnly || matchesRecord(base, await store.readShared(owner))) return failed;
    }
    return failed;
  } catch {
    return failed;
  }
}
