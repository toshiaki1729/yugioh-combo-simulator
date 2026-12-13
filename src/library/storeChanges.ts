import type { Diagnostic } from '../core';
import { refuseDamagedRoute } from '../moves';
import { decodeRecord } from './decodeRecord';
import { exportLibrary } from './envelope';
import { readLibrary } from './readLibrary';
import { getRecordRoute, readRecordKey, recordKey, type LibraryRecords } from './records';
import type { LibrarySelection, PendingChange, SaveError, StoreSnapshot } from './store';

const storeMessages = {
  'owner-changed': 'ログイン状態やアカウントが変わったため、この変更を保存できません。',
};

// 書き出す時刻（ISO 形式）とビルドの版を入れる余白を先に確保する。
const EXPORT_METADATA_BYTES = 128;

/** 取り込みと、別のタブの変更を合わせた後の保存で同じ上限を守る。 */
export function checkLibrarySize(records: LibraryRecords): Diagnostic | undefined {
  const result = exportLibrary(records, {
    exportedAt: '', appVersion: ' '.repeat(EXPORT_METADATA_BYTES),
  });
  if (!result.ok) return result.diagnostic;
}

function getRevision(snapshot: StoreSnapshot, key: string) {
  return Object.hasOwn(snapshot.revisions, key) ? snapshot.revisions[key] : null;
}

/** 追加・更新・削除で原文が変わった記録を返す。 */
export function changedKeys(before: LibraryRecords, after: LibraryRecords) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => before[key] !== after[key]);
}

// 取り込みは一括で保存し、送信だけは破損したルートごとに分ける。
function planPublication(before: LibraryRecords, after: LibraryRecords) {
  const keys = changedKeys(before, after);
  if (!keys.length) return [];
  const created = new Set<string>();
  for (const key of keys) {
    if (Object.hasOwn(before, key)) continue;
    const address = readRecordKey(key);
    if (address?.kind === 'route') created.add(address.id);
  }
  if (!created.size) return [keys];
  const publish = new Set<string>();
  const held = new Map<string, string[]>();
  const { preserved } = readLibrary(after);
  for (const id of created) {
    const key = recordKey('route', id);
    if (Object.hasOwn(preserved, key)) {
      held.set(id, []);
      continue;
    }
    // 先にルートが公開されたときも、古い版に基づくデッキ削除を拒めるようにする。
    const parent = getParent(key, after);
    if (parent) publish.add(parent);
  }
  for (const key of keys) {
    const route = getRecordRoute(key);
    const group = route === undefined ? undefined : held.get(route);
    if (group) group.push(key);
    else publish.add(key);
  }
  return [[...publish], ...held.values()].filter(group => group.length);
}

// 削除より前の送信待ちに破損があると、削除だけが失敗したときにサーバーに破損が残る。
function retainSuspensions(base: StoreSnapshot, entries: PendingChange['entries']) {
  const removed = entries.filter(entry => entry.value === null
    && readRecordKey(entry.key)?.kind === 'route');
  if (!removed.length || !base.pending.length) return base.pending;
  const { preserved } = readLibrary(base.records);
  const locked = new Set(removed.filter(({ key }) => Object.hasOwn(preserved, key))
    .map(({ key }) => getRecordRoute(key)));
  if (!locked.size) return base.pending;
  return base.pending.map(change => {
    const hasDamage = change.entries.some(({ key }) => locked.has(getRecordRoute(key)));
    return hasDamage ? { ...change, isSuspended: true } : change;
  });
}

function applyChange(base: StoreSnapshot, records: LibraryRecords, selection: LibrarySelection,
  id: string, groups: string[][], hasConflict: boolean): StoreSnapshot {
  const merged = new Map(Object.entries(base.records));
  const revisions = new Map(Object.entries(base.revisions));
  const changes = groups.map((keys, index): PendingChange => {
    const changeId = index === 0 ? id : `${id}:${index}`;
    const entries = keys.map(key => {
      const value = Object.hasOwn(records, key) ? records[key] : null;
      if (value === null) merged.delete(key);
      else merged.set(key, value);
      revisions.set(key, changeId);
      return { key, value, baseRevision: getRevision(base, key) };
    });
    return { id: changeId, entries, ...(hasConflict && { error: 'conflict' }) };
  });
  const next = Object.fromEntries(merged);
  const refusal = checkLibrarySize(next);
  if (refusal) return { ...base, refusal };
  const pending = retainSuspensions(base, changes.flatMap(change => change.entries));
  return { ...base, selection, records: next, revisions: Object.fromEntries(revisions),
    pending: [...pending, ...changes], refusal: undefined,
    ...(hasConflict && { isLocalConflict: true, conflict: true, conflictKeys: groups.flat() }) };
}

/** ブラウザに書けないときも、再試行に必要な変更の ID と順序は残す。 */
export function advanceStoreSnapshot(base: StoreSnapshot, records: LibraryRecords,
  selection: LibrarySelection, changeId: string): StoreSnapshot {
  const groups = planPublication(base.records, records);
  if (!groups.length) return { ...base, selection, refusal: undefined };
  return applyChange(base, records, selection, changeId, groups, false);
}

/** 保存や送信の順序を確認するため、環境やデッキへの参照を取り出す。 */
export function getParent(key: string, records: LibraryRecords) {
  if (!Object.hasOwn(records, key)) return;
  const address = readRecordKey(key);
  if (address?.kind === 'deckVersion') return recordKey('deck', address.scope);
  if (address?.kind !== 'route' && address?.kind !== 'deck') return;
  const row = decodeRecord(key, records[key]);
  if (!row.ok) return;
  if (row.value.kind === 'route') return recordKey('deck', row.value.value.opening.deck.deckId);
  if (row.value.kind === 'deck') {
    const { environmentId } = row.value.value.warnings;
    if (environmentId !== null) return recordKey('environment', environmentId);
  }
}

function hasDeletedParent(added: string[], source: LibraryRecords, base: LibraryRecords,
  other: LibraryRecords) {
  return added.some(key => {
    const parent = getParent(key, source);
    return parent !== undefined && Object.hasOwn(base, parent) && !Object.hasOwn(other, parent);
  });
}

function hasOverlap(current: StoreSnapshot, base: StoreSnapshot, records: LibraryRecords,
  keys: string[], routes: Set<string>) {
  if (keys.some(key => getRevision(base, key) !== getRevision(current, key))) return true;
  const concurrent = changedKeys(base.records, current.records);
  if (!concurrent.length) return false;
  return concurrent.some(key => {
    const id = getRecordRoute(key);
    return keys.includes(key) || (id !== undefined && routes.has(id));
  }) || hasDeletedParent(keys, records, base.records, current.records)
    || hasDeletedParent(concurrent, current.records, base.records, records);
}

// タブが最後に読んだ後で記録が欠けた場合も、変更の保存直前の原文で判断する。
function checkDamage(current: LibraryRecords, records: LibraryRecords, routes: Set<string>) {
  const edited = new Set([...routes].filter(id => Object.hasOwn(records, recordKey('route', id))
    && Object.hasOwn(current, recordKey('route', id))));
  if (!edited.size) return;
  const scoped = Object.fromEntries(Object.entries(current).filter(([key]) => {
    const id = getRecordRoute(key);
    return id === undefined || edited.has(id);
  }));
  for (const route of readLibrary(scoped).routes) {
    const refusal = refuseDamagedRoute(route.book);
    if (refusal) return refusal.diagnostic;
  }
}

/** 同じ記録に対する競合は自分のタブだけに残し、独立した変更は両方保存する。 */
export function commitSnapshot(current: StoreSnapshot, base: StoreSnapshot,
  records: LibraryRecords, selection: LibrarySelection, id: string): StoreSnapshot {
  if (base.owner !== current.owner) {
    const code = 'owner-changed';
    return { ...current, refusal: { code, reason: storeMessages[code], path: [] } };
  }
  if (current.pending.some(change => change.id === id)) return current;
  const groups = planPublication(base.records, records);
  const keys = groups.flat();
  if (!keys.length) return { ...current, selection };
  const routes = new Set(keys.map(getRecordRoute).filter(route => route !== undefined));
  const refusal = checkDamage(current.records, records, routes);
  if (refusal) return { ...current, refusal };
  if (hasOverlap(current, base, records, keys, routes)) {
    return applyChange({ ...base, consent: current.consent }, records, selection, id, [keys], true);
  }
  return applyChange(current, records, selection, id, groups, false);
}

/** 別の変更への応答や、後から届いた失敗は受領済みの記録を変えない。 */
export function settleSnapshot(current: StoreSnapshot, id: string,
  outcome: 'saved' | SaveError): StoreSnapshot {
  const found = current.pending.find(change => change.id === id);
  if (!found || found.error === 'conflict') return current;
  const pending = current.pending.flatMap(change => {
    if (change !== found) return [change];
    return outcome === 'saved' ? [] : [{ ...change, error: outcome }];
  });
  if (outcome !== 'conflict') return { ...current, pending };
  const keys = new Set([...current.conflictKeys, ...found.entries.map(entry => entry.key)]);
  return { ...current, pending, conflict: true, conflictKeys: [...keys] };
}
