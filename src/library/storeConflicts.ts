import { matchesRecord } from '../core';
import { decodeRecord } from './decodeRecord';
import {
  getRecordRoute, parseRecordJson, readRecordKey, recordKey, type LibraryRecords,
} from './records';
import { selectSnapshot } from './selection';
import { commitSnapshot, getParent, settleSnapshot } from './storeChanges';
import type { LibrarySelection, SaveError, StorePartition, StoreSnapshot } from './store';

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
    const parent = getParent(key, copy) ?? getParent(key, shared);
    if (parent && Object.hasOwn(shared, parent) !== Object.hasOwn(copy, parent)) {
      connect(key, parent);
    }
    if (readRecordKey(key)?.kind !== 'route') continue;
    const row = decodeRecord(key, copy[key] ?? shared[key]);
    if (!row.ok || row.value.kind !== 'route') continue;
    const deck = row.value.value.opening.deck;
    const version = recordKey('deckVersion', deck.deckId, row.value.value.deckVersionId
      ?? deck.revision);
    if (different.has(version)) connect(key, version);
  }
  // Set の走査中に加えた参照先もたどる。記録の並び順には依存しない。
  for (const key of related) {
    for (const linked of links.get(key) ?? []) related.add(linked);
  }
  return related;
}

/** 競合した記録だけをこのタブの内容に戻し、ほかの記録は共有区画の最新版を使う。 */
export function getClientSnapshot(saved: StorePartition, clientId: string): StoreSnapshot {
  const copies = [...saved.conflicts].filter(([, row]) => row.clientId === clientId);
  const latest = copies.at(-1)?.[1].snapshot;
  if (!latest) return saved.current;
  const { current } = saved;
  const records = new Map(Object.entries(current.records));
  const revisions = new Map(Object.entries(current.revisions));
  const pending = [...current.pending];
  const keys = new Set(current.conflictKeys);
  for (const [id, { snapshot }] of copies) {
    const change = snapshot.pending.find(row => row.id === id);
    if (!change) continue;
    if (snapshot.isLocalConflict) pending.push(change);
    const entries = change.entries.map(entry => entry.key);
    for (const key of entries) keys.add(key);
    const related = collectRelated(entries, current.records, snapshot.records);
    for (const key of related) {
      if (Object.hasOwn(snapshot.records, key)) records.set(key, snapshot.records[key]);
      else records.delete(key);
      if (Object.hasOwn(snapshot.revisions, key)) revisions.set(key, snapshot.revisions[key]);
      else revisions.delete(key);
    }
    // 応答の前後に同じタブで続けた入力は、競合時点の控えとは別に画面に残す。
    if (snapshot.isLocalConflict) continue;
    const start = current.pending.findIndex(row => row.id === id);
    for (const later of current.pending.slice(start + 1)) {
      if (saved.origins.get(later.id)?.clientId !== clientId) continue;
      for (const entry of later.entries.filter(row => related.has(row.key))) {
        applyEntry(records, entry.key, entry.value);
        revisions.set(entry.key, later.id);
      }
    }
  }
  return { ...current, records: Object.fromEntries(records),
    revisions: Object.fromEntries(revisions),
    pending, isLocalConflict: true, conflict: true, conflictKeys: [...keys],
    selection: latest.selection, selectionProblem: latest.selectionProblem };
}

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
    if (row.clientId !== clientId) continue;
    const snapshot = { ...row.snapshot, selection: selected.selection,
      selectionProblem: selected.selectionProblem };
    conflicts.set(id, { clientId, snapshot });
  }
  return { ...saved, conflicts };
}

/** 変更先が競合と無関係なら、競合を持つタブからも共有区画に保存する。 */
export function commitPartition(saved: StorePartition, clientId: string, base: StoreSnapshot,
  records: LibraryRecords, selection: LibrarySelection, id: string): StorePartition {
  const { current } = saved;
  const next = commitSnapshot(current, base, records, selection, id);
  if (next === current || saved.conflicts.has(id)) return saved;
  if (next.refusal) return { ...saved, current: next };
  if (next.isLocalConflict) {
    const conflicts = new Map(saved.conflicts);
    conflicts.set(id, { clientId, snapshot: next });
    return selectPartition({ ...saved, conflicts }, clientId, selection);
  }
  // 応答待ちの間に別の変更が入っても、競合した時点の内容を書き出せるようにする。
  const origins = new Map(saved.origins);
  if (next.owner !== null) {
    for (const change of next.pending.slice(current.pending.length)) {
      const before = new Map<string, string | null>();
      for (const { key } of change.entries) before.set(key, current.records[key] ?? null);
      origins.set(change.id, { clientId, changeId: id, before });
    }
  }
  const merged = { ...saved, current: selectSnapshot(next, selection), origins };
  if (![...saved.conflicts.values()].some(row => row.clientId === clientId)) return merged;
  return selectPartition(merged, clientId, selection);
}

/** 送信したタブとは別のタブが再送した場合も、変更を作ったタブの控えにする。 */
export function settlePartition(saved: StorePartition, clientId: string, id: string,
  outcome: 'saved' | SaveError): StorePartition {
  const current = settleSnapshot(saved.current, id, outcome);
  if (current === saved.current) return saved;
  const conflicts = new Map(saved.conflicts);
  const origins = new Map(saved.origins);
  if (outcome === 'conflict') {
    const records = new Map(Object.entries(current.records));
    const revisions = new Map(Object.entries(current.revisions));
    const source = origins.get(id);
    for (const origin of [...origins.values()].reverse()) {
      if (origin.changeId === source?.changeId) break;
      for (const [key, value] of origin.before) applyEntry(records, key, value);
    }
    const failed = current.pending.find(change => change.id === id)!;
    for (const { key } of failed.entries) revisions.set(key, id);
    const snapshot = { ...current, records: Object.fromEntries(records),
      revisions: Object.fromEntries(revisions) };
    conflicts.set(id, { clientId: source?.clientId ?? clientId, snapshot });
  }
  const pending = new Set(current.pending.filter(row => row.error !== 'conflict')
    .map(row => row.id));
  for (const key of origins.keys()) {
    if (pending.has(key)) break;
    origins.delete(key);
  }
  return { current, conflicts, origins };
}
