import type { RemoteImage } from './publication';
import { getDependencies } from './publicationPlan';
import { getScope } from './records';
import type { PendingChange, StoreSnapshot } from './store';

function hasRecord(source: RemoteImage, key: string) {
  return Object.hasOwn(source.records, key) || source.missing.includes(key);
}

function preserveReference(scopes: Set<string>, source: RemoteImage, selected: RemoteImage,
  parent: string, scope: string) {
  if (hasRecord(source, parent) && !hasRecord(selected, parent)) scopes.add(scope);
}

// 受領を確認する間の編集を守る。参照が切れる場合だけ、必要な親や子も同じ側から取る。
function getLocalScopes(local: RemoteImage, image: RemoteImage, pending: PendingChange[]) {
  const scopes = new Set<string>();
  for (const change of pending) {
    for (const { key } of change.entries) {
      if (!change.guards?.includes(key)) scopes.add(getScope(key));
    }
  }
  const keys = new Set([...Object.keys(local.revisions), ...Object.keys(image.revisions)]);
  let count: number;
  do {
    count = scopes.size;
    for (const key of keys) {
      if (key !== getScope(key)) continue;
      const source = scopes.has(key) ? local : image;
      const parents = source.parents?.[key] ?? getDependencies(key, source.records);
      for (const parent of parents) {
        const selected = scopes.has(parent) ? local : image;
        preserveReference(scopes, source, selected, parent, source === local ? parent : key);
      }
    }
  } while (scopes.size !== count);
  return scopes;
}

/** 受領確認専用。新しい端末の編集がある範囲は本文・版・所属をまとめて維持する。 */
export function refreshScopes(current: StoreSnapshot, image: RemoteImage,
  pending: PendingChange[]): RemoteImage {
  if (!pending.length) {
    return { ...image, parents: image.parents, editRevisions: image.editRevisions };
  }
  const local = { ...current, missing: current.missing ?? [] };
  const scopes = getLocalScopes(local, image, pending);
  const records: Record<string, string> = {};
  const revisions: Record<string, string> = {};
  const editRevisions: Record<string, string> = {};
  const parents: Record<string, readonly string[]> = {};
  const missing: string[] = [];
  for (const source of [image, local]) {
    for (const [key, revision] of Object.entries(source.revisions)) {
      if (scopes.has(getScope(key)) !== (source === local)) continue;
      revisions[key] = revision;
      if (source.editRevisions?.[key]) editRevisions[key] = source.editRevisions[key];
      if (Object.hasOwn(source.records, key)) records[key] = source.records[key];
      if (source.missing.includes(key)) missing.push(key);
      if (source.parents?.[key]) parents[key] = source.parents[key];
    }
  }
  return { records, revisions, editRevisions, missing, parents };
}
