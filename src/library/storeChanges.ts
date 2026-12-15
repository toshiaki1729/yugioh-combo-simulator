import type { Diagnostic } from '../core';
import { refuseDamagedRoute } from '../moves';
import { decodeRecord } from './decodeRecord';
import {
  getPriorParents, hasChangedForDeletion, isItemRemoval, refuseStaleLibrary,
} from './deletion';
import { exportLibrary } from './envelope';
import type { LibraryItem } from './operations';
import {
  changedKeys, expandDeletion, getParent, planPublication, updateParents,
} from './publicationPlan';
import { readLibrary } from './readLibrary';
import { refuseLibrary } from './libraryMessages';
import {
  getRecordRoute, matchesRecordContent, readRecordKey, recordKey, type LibraryRecords,
} from './records';
import type { LibrarySelection, PendingChange, SaveError, StoreSnapshot } from './store';

export { changedKeys, getParent };

const storeMessages = {
  'owner-changed': 'ログイン状態やアカウントが変わったため、この変更を保存できません。',
};

/** 書き出す時刻（ISO 形式）とビルドの版を入れる余白を先に確保する。 */
export const EXPORT_METADATA_BYTES = 128;
// 未ログインの区画は送信しない。正本と競合の控えは履歴とは別に残す。
const SIGNED_OUT_HISTORY = 32;

/** 取り込みと、別のタブの変更を合わせた後の保存で同じ上限を守る。 */
export function checkLibrarySize(records: LibraryRecords): Diagnostic | undefined {
  const result = exportLibrary(records, {
    exportedAt: '', appVersion: ' '.repeat(EXPORT_METADATA_BYTES),
  });
  if (!result.ok) return result.diagnostic;
}

function getRevision(snapshot: StoreSnapshot, key: string) {
  let revision = Object.hasOwn(snapshot.revisions, key) ? snapshot.revisions[key] : null;
  // 読み込み直後の照合用の版は公開版のまま。後続は先行分の受領を前提に並べる。
  for (const change of snapshot.pending) {
    if (!change.guards?.includes(key) || change.error === 'conflict') continue;
    const guard = change.entries.find(entry => entry.key === key);
    if (guard?.baseRevision === revision) revision = change.id;
  }
  return revision;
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
  const missing = new Set(base.missing);
  const revisions = new Map(Object.entries(base.revisions));
  const changes = groups.map((keys, index): PendingChange => {
    const changeId = index === 0 ? id : `${id}:${index}`;
    const entries = keys.map(key => {
      const value = Object.hasOwn(records, key) ? records[key] : null;
      if (value === null) {
        merged.delete(key);
        missing.delete(key);
      } else merged.set(key, value);
      revisions.set(key, changeId);
      return { key, value, baseRevision: getRevision(base, key) };
    });
    const restored = entries.filter(({ key, baseRevision, value }) =>
      baseRevision !== null && value !== null && !Object.hasOwn(base.records, key)
      && !base.missing?.includes(key)).map(entry => entry.key);
    const guards = keys.filter(key => Object.hasOwn(records, key)
      && records[key] === base.records[key]);
    const dependencies = keys.flatMap(key => {
      const parent = getParent(key, records);
      if (!parent || keys.includes(parent) || parent === getParent(key, base.records)) return [];
      return [{ key: parent, baseRevision: getRevision(base, parent) }];
    });
    const priorParents = base.owner === null ? undefined : getPriorParents(base, records, keys);
    return { id: changeId, entries, ...(hasConflict && { error: 'conflict' }),
      ...(priorParents && { priorParents }),
      ...(restored.length && { restored }),
      ...(guards.length && { guards }), ...(dependencies.length && { dependencies }) };
  });
  const next = Object.fromEntries(merged);
  const refusal = checkLibrarySize(next);
  if (refusal) return { ...base, refusal };
  const entries = changes.flatMap(change => change.entries);
  const previous = retainSuspensions(base, entries);
  const pending = [...previous, ...changes];
  return { ...base, selection, records: next, revisions: Object.fromEntries(revisions),
    parents: updateParents(base, next, entries),
    ...(base.missing && { missing: [...missing] }),
    pending: base.owner === null ? pending.slice(-SIGNED_OUT_HISTORY) : pending, refusal: undefined,
    ...(hasConflict && { isLocalConflict: true, conflict: true, conflictKeys: groups.flat() }) };
}

/** ブラウザに書けないときも、再試行に必要な変更の ID と順序は残す。 */
export function advanceStoreSnapshot(base: StoreSnapshot, records: LibraryRecords,
  selection: LibrarySelection, changeId: string, confirmedDeletion?: LibraryItem): StoreSnapshot {
  records = expandDeletion(base, records, confirmedDeletion);
  const groups = planPublication(base, records, confirmedDeletion);
  if (!groups.length) return { ...base, selection, refusal: undefined };
  return applyChange(base, records, selection, changeId, groups, false);
}

function hasDeletedParent(added: string[], source: LibraryRecords, base: LibraryRecords,
  other: LibraryRecords) {
  return added.some(key => {
    const parent = getParent(key, source);
    return parent !== undefined && Object.hasOwn(base, parent) && !Object.hasOwn(other, parent);
  });
}

// 最初の書き込み失敗時から、再エンコードだけで変わった記録には変更 ID を付けない。
function getMemoryEdits(before: LibraryRecords, after: LibraryRecords) {
  return changedKeys(before, after).filter(key => !Object.hasOwn(before, key)
    || !Object.hasOwn(after, key) || !matchesRecordContent(before[key], after[key]));
}

/** 書き込みの失敗順は入力順とは限らない。元の版から変更した記録だけを控えに反映する。 */
export function mergeMemoryRecords(base: StoreSnapshot, records: LibraryRecords,
  retained: StoreSnapshot, confirmedDeletion?: LibraryItem): LibraryRecords | undefined {
  records = expandDeletion(base, records, confirmedDeletion);
  const edits = getMemoryEdits(base.records, records);
  if (base !== retained) {
    const routes = new Set(edits.map(getRecordRoute).filter(route => route !== undefined));
    if (hasOverlap(retained, base, records, edits, routes, true, getMemoryEdits)) return;
  }
  const merged = { ...retained.records };
  for (const key of edits) {
    if (Object.hasOwn(records, key)) merged[key] = records[key];
    else delete merged[key];
  }
  return merged;
}

function hasOverlap(current: StoreSnapshot, base: StoreSnapshot, records: LibraryRecords,
  keys: string[], routes: Set<string>, ignoreUnchangedGuards: boolean, getChanges = changedKeys) {
  const changed = keys.some(key => ignoreUnchangedGuards
    ? hasChangedForDeletion(base, current, key)
    : getRevision(base, key) !== getRevision(current, key));
  if (changed) return true;
  const concurrent = getChanges(base.records, current.records);
  if (!concurrent.length) return false;
  return concurrent.some(key => {
    const id = getRecordRoute(key);
    return keys.includes(key) || (id !== undefined && routes.has(id));
  }) || hasDeletedParent(keys, records, base.records, current.records)
    || hasDeletedParent(concurrent, current.records, base.records, records);
}

// タブが最後に読んだ後で記録が欠けた場合も、変更の保存直前の原文で判断する。
function checkDamage(snapshot: StoreSnapshot, records: LibraryRecords, routes: Set<string>) {
  const { records: current, missing } = snapshot;
  const edited = new Set([...routes].filter(id => Object.hasOwn(records, recordKey('route', id))
    && Object.hasOwn(current, recordKey('route', id))));
  for (const id of routes) {
    const key = recordKey('route', id);
    if (!Object.hasOwn(records, key)) continue;
    const hasHeader = Object.hasOwn(current, key);
    if (missing?.includes(key) || (hasHeader && !decodeRecord(key, current[key]).ok)) {
      return refuseLibrary('invalid-record', ['records', key]).diagnostic;
    }
  }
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
  records: LibraryRecords, selection: LibrarySelection, id: string,
  confirmedDeletion?: LibraryItem): StoreSnapshot {
  if (base.owner !== current.owner) {
    const code = 'owner-changed';
    return { ...current, refusal: { code, reason: storeMessages[code], path: [] } };
  }
  records = expandDeletion(base, records, confirmedDeletion);
  const groups = planPublication(base, records, confirmedDeletion);
  const keys = groups.flat();
  const routes = new Set(keys.map(getRecordRoute).filter(route => route !== undefined));
  const refusal = checkDamage(current, records, routes);
  if (refusal) return { ...current, refusal };
  if (base.owner !== null && base.recoveryVersion !== current.recoveryVersion) {
    return { ...current, refusal: refuseStaleLibrary() };
  }
  if (!keys.length) return { ...current, selection };
  const continuesLoss = base.isLocalConflict && keys.some(key => base.conflictKeys.includes(key));
  const isDeletion = base.owner !== null && isItemRemoval(base, records, confirmedDeletion);
  if (continuesLoss || hasOverlap(current, base, records, keys, routes, isDeletion)) {
    if (isDeletion) return { ...current, refusal: refuseStaleLibrary() };
    return applyChange({ ...base, consent: current.consent }, records, selection, id, [keys], true);
  }
  return applyChange(current, records, selection, id, groups, false);
}

/** 別の変更への応答や、後から届いた失敗は受領済みの記録を変えない。 */
export function settleSnapshot(current: StoreSnapshot, id: string,
  outcome: 'saved' | SaveError, submitted?: PendingChange): StoreSnapshot {
  const found = current.pending.find(change => change.id === id);
  if (!found || found.error === 'conflict') return current;
  const pending = current.pending.flatMap(change => {
    if (change !== found) return [change];
    return outcome === 'saved' ? [] : [{ ...change, error: outcome }];
  });
  if (outcome === 'saved' && found.guards) {
    const revisions = { ...current.revisions };
    const accepted = submitted?.id === id ? submitted : found;
    for (const { key, baseRevision } of accepted.entries) {
      if (found.guards.includes(key) && revisions[key] === baseRevision) revisions[key] = id;
    }
    return { ...current, pending, revisions };
  }
  if (outcome !== 'conflict') return { ...current, pending };
  const edits = found.entries.filter(entry => !found.guards?.includes(entry.key));
  const keys = new Set([...current.conflictKeys, ...edits.map(entry => entry.key)]);
  return { ...current, pending, conflict: true, conflictKeys: [...keys] };
}
