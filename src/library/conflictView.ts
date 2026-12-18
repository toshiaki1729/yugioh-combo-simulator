import { matchesRecord } from '../core';
import { decodeRecord } from './decodeRecord';
import { getDependencies } from './publication';
import { changedKeys, updateParents } from './publicationPlan';
import {
  getRecordRoute, parseRecordJson, readRecordKey, recordKey, type LibraryRecords,
} from './records';
import { checkLibrarySize } from './storeChanges';
import type { StorePartition, StoreSnapshot } from './store';

// 警戒設定や名前だけの競合なら、もう一方のタブが同じ下書きで作った初手も表示する。
function hasDifferentDraft(key: string, shared: LibraryRecords, copy: LibraryRecords) {
  if (!Object.hasOwn(copy, key) || !Object.hasOwn(shared, key)) return false;
  const local = decodeRecord(key, copy[key]);
  const other = decodeRecord(key, shared[key]);
  if (!local.ok || local.value.kind !== 'deck' || !other.ok || other.value.kind !== 'deck') {
    return false;
  }
  return !matchesRecord(local.value.value.draft, other.value.value.draft);
}

// ルートを削除しても構築版は残るので、参照元の有無にかかわらず構築版から調べる。
function linkVersions(keys: Set<string>, shared: LibraryRecords, copy: LibraryRecords,
  connect: (key: string, parent: string) => void) {
  const different = new Set<string>();
  for (const key of keys) {
    if (shared[key] === copy[key]) continue;
    const address = readRecordKey(key);
    if (address?.kind !== 'deckVersion') continue;
    const deck = recordKey('deck', address.scope);
    if (Object.hasOwn(shared, key) && Object.hasOwn(copy, key)) {
      if (matchesRecord(parseRecordJson(shared[key]), parseRecordJson(copy[key]))) continue;
      connect(key, deck);
    } else if (hasDifferentDraft(deck, shared, copy)) {
      connect(key, deck);
    }
    different.add(key);
  }
  return different;
}

// 同じルートの別の版を混ぜない。親が削除された場合は、そこから読めなくなる子も一緒に扱う。
function collectRelated(keys: readonly string[], shared: LibraryRecords, copy: LibraryRecords) {
  const related = new Set(keys);
  const links = new Map<string, string[]>();
  function connect(key: string, parent: string) {
    const children = links.get(parent) ?? [];
    children.push(key);
    links.set(parent, children);
    const parents = links.get(key) ?? [];
    parents.push(parent);
    links.set(key, parents);
  }
  const all = new Set([...Object.keys(shared), ...Object.keys(copy)]);
  const different = linkVersions(all, shared, copy, connect);
  for (const key of all) {
    const route = getRecordRoute(key);
    if (route !== undefined && key !== recordKey('route', route)) {
      connect(key, recordKey('route', route));
      continue;
    }
    // 受領確認で新たに環境を参照したデッキは、削除時の控えにはその参照がない。
    const [localParent, version] = getDependencies(key, copy);
    const [otherParent, otherVersion] = getDependencies(key, shared);
    for (const parent of new Set([localParent, otherParent])) {
      if (parent && Object.hasOwn(shared, parent) !== Object.hasOwn(copy, parent)) {
        connect(key, parent);
      }
    }
    if (otherVersion && otherVersion !== version && different.has(otherVersion)) {
      connect(key, otherVersion);
    }
    if (!version) continue;
    if (different.has(version)) connect(key, version);
    // 古い控えが構築版を外していても、後のルートが参照する同一内容の版を戻す。
    // その版を使う別のルートにはさかのぼらない。
    else links.set(key, [...links.get(key) ?? [], version]);
  }
  // Set の走査中に加えた参照先もたどる。記録の並び順には依存しない。
  for (const key of related) {
    for (const linked of links.get(key) ?? []) related.add(linked);
  }
  return related;
}

/** 競合した記録だけをこのタブの内容に戻し、ほかの記録は共有区画の最新版を使う。 */
export function getClientSnapshot(saved: StorePartition, clientId: string): StoreSnapshot {
  const copies = [...saved.conflicts].filter(([, row]) =>
    row.clientId === clientId && !row.detached);
  const copy = copies.at(-1)?.[1];
  if (!copy) return saved.current;
  const latest = copy.snapshot;
  const { current } = saved;
  const records = { ...current.records };
  const revisions = new Map(Object.entries(current.revisions));
  const pending = [...current.pending];
  const keys = new Set(current.conflictKeys);
  for (const [id, { snapshot }] of copies) {
    const change = snapshot.pending.find(row => row.id === id);
    if (!change) continue;
    if (snapshot.isLocalConflict) pending.push(change);
    // ローカル競合だけは元の構築を含む入力のまま残す。送信の照合用の版は表示に使わない。
    const entries = change.entries.map(entry => entry.key)
      .filter(key => snapshot.isLocalConflict || !change.guards?.includes(key));
    for (const key of entries) keys.add(key);
    const related = collectRelated(entries, records, snapshot.records);
    for (const key of related) {
      if (Object.hasOwn(snapshot.records, key)) records[key] = snapshot.records[key];
      else delete records[key];
      if (Object.hasOwn(snapshot.revisions, key)) revisions.set(key, snapshot.revisions[key]);
      else revisions.delete(key);
    }
  }
  // 合わせると上限を超える場合は、書き出せる最新の控えを保存時の版とともに開く。
  const view = checkLibrarySize(records)
    ? copy.boundedView ?? { records: latest.records, revisions: latest.revisions }
    : { records, revisions: Object.fromEntries(revisions) };
  const changes = changedKeys(current.records, view.records).map(key => ({
    key, value: view.records[key] ?? null, baseRevision: current.revisions[key] ?? null,
  }));
  return { ...current, ...view, parents: updateParents(current, view.records, changes),
    pending, isLocalConflict: true, conflict: true, conflictKeys: [...keys],
    selection: latest.selection, selectionProblem: latest.selectionProblem };
}
