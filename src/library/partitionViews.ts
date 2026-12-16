import { getClientSnapshot } from './storeConflicts';
import type { CopyList, RecoveryDetails, StorePartition, StoreSnapshot } from './store';

/** 画面用の記録と送信対象は、必ず同じ時点の区画から取り出す。 */
export function readPartitionView(saved: StorePartition, clientId: string) {
  const snapshot = getClientSnapshot(saved, clientId);
  if (snapshot.owner === null || snapshot === saved.current) return snapshot;
  return { ...snapshot, shared: saved.current };
}

/** 区画の確定順は、記録やその保存の版とは別に、呼び出し元に渡す各表示に結び付ける。 */
export function createPartitionViews() {
  const partitions = new WeakMap<StoreSnapshot | CopyList, StorePartition>();
  function track<T extends StoreSnapshot | CopyList>(saved: StorePartition, value: T) {
    partitions.set(value, saved);
    return value;
  }
  function view(saved: StorePartition, clientId: string,
    result?: { refusal?: StoreSnapshot['refusal']; recovery?: RecoveryDetails }) {
    return track(saved, { ...readPartitionView(saved, clientId), ...result });
  }
  return { view, track, partitionOf: (value: StoreSnapshot | CopyList) => partitions.get(value),
    versionOf: (view: StoreSnapshot) => partitions.get(view)?.version };
}
