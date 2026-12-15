import type { Diagnostic } from '../core';
import type { LibraryItem } from './operations';
import { getDeletedScopes, getDependencies } from './publicationPlan';
import { getScope, readRecordKey, recordKey, type LibraryRecords } from './records';
import type { PendingChange, StorePartition, StoreSnapshot } from './store';

const deletionMessages = {
  'deletion-pending': (ids: string[]) =>
    `未保存の変更（変更 ID: ${ids.join('、')}）があるため、削除できません。変更を保存するか、「新しい変更を読み込む」で控えに移し、サーバーのデータを読み込んでください。`,
  'stale-library': 'ライブラリが更新されたため、この変更を保存できません。画面を再読み込みしてください。',
};

/** 共有区画を照合できないときにも、削除を含む操作を見分ける。 */
export function isItemRemoval(base: StoreSnapshot, records: LibraryRecords,
  confirmed?: LibraryItem) {
  return !!confirmed || Object.keys(base.records).some(key =>
    !Object.hasOwn(records, key) && key === getScope(key) && readRecordKey(key) !== undefined);
}

/** 古い版に対する削除を競合の控えとして受け付けず、再確認を求める。 */
export function refuseStaleLibrary(): Diagnostic {
  const code = 'stale-library';
  return { code, path: [], reason: deletionMessages[code] };
}

/** 変更後の索引から消える参照先も、変更が受領されるまでは削除の照合に使う。 */
export function getPriorParents(base: StoreSnapshot, records: LibraryRecords, keys: string[]) {
  const prior: Record<string, readonly string[]> = {};
  for (const key of keys) {
    if (getScope(key) !== key) continue;
    if (base.records[key] === records[key] && !base.missing?.includes(key)) continue;
    const before = base.parents?.[key] ?? getDependencies(key, base.records);
    if (!before.length) continue;
    const after = getDependencies(key, records);
    if (before.some(parent => !after.includes(parent))) prior[key] = before;
  }
  if (Object.keys(prior).length) return prior;
}

function getWorkingChanges(saved: StorePartition) {
  const changes = [...saved.current.pending];
  for (const [id, row] of saved.conflicts) {
    if (row.detached || !row.snapshot.isLocalConflict) continue;
    const local = row.snapshot.pending.find(change => change.id === id);
    if (local) changes.push(local);
  }
  return changes;
}

function getLiveKeys(snapshot: StoreSnapshot) {
  return [...Object.keys(snapshot.records), ...snapshot.missing ?? []];
}

// 参照先の照合は削除の範囲を広げない。たとえば同じデッキの別のルートは含めない。
function getRelatedScopes(base: StoreSnapshot, current: StoreSnapshot,
  changes: PendingChange[], removed: Set<string>) {
  const links = new Map<string, Set<string>>();
  function link(key: string, parents: readonly string[]) {
    if (!parents.length) return;
    const previous = links.get(key) ?? new Set<string>();
    for (const parent of parents) previous.add(parent);
    links.set(key, previous);
  }
  for (const source of [base, current]) {
    for (const key of getLiveKeys(source)) {
      if (key !== getScope(key)) continue;
      link(key, source.parents?.[key] ?? getDependencies(key, source.records));
    }
  }
  for (const change of changes) {
    for (const { key, value } of change.entries) {
      if (key !== getScope(key) || change.guards?.includes(key)) continue;
      link(key, change.priorParents?.[key] ?? []);
      if (value !== null) link(key, getDependencies(key, { [key]: value }));
    }
  }
  const related = new Set(removed);
  for (const key of related) {
    for (const parent of links.get(key) ?? []) related.add(parent);
  }
  for (const [key, parents] of links) {
    if ([...parents].some(parent => removed.has(parent))) related.add(key);
  }
  return related;
}

/** 別の初手の作成が加えた照合用の版だけなら、削除の再確認は不要。 */
export function hasChangedForDeletion(base: StoreSnapshot, current: StoreSnapshot, key: string) {
  const expected = base.revisions[key];
  let revision: string | null = current.revisions[key];
  if (expected === revision) return false;
  for (const change of [...current.pending].reverse()) {
    if (revision !== change.id || !change.guards?.includes(key)) continue;
    revision = change.entries.find(entry => entry.key === key)!.baseRevision;
    if (revision === expected) return false;
  }
  return true;
}

function hasStaleMembership(base: StoreSnapshot, current: StoreSnapshot, records: LibraryRecords,
  removed: Set<string>, related: Set<string>) {
  const keys = new Set([...getLiveKeys(base), ...getLiveKeys(current), ...Object.keys(records)]);
  for (const key of keys) {
    const scope = getScope(key);
    if (related.has(scope) && (base.records[key] !== current.records[key]
      || !!base.missing?.includes(key) !== !!current.missing?.includes(key)
      || hasChangedForDeletion(base, current, key))) return true;
    if (removed.has(scope) || scope !== key) continue;
    if (readRecordKey(key)?.kind === 'deckVersion' && Object.hasOwn(base.records, key)
      && !Object.hasOwn(records, key)) return true;
    const parents = records[key] === base.records[key] ? base.parents?.[key] : undefined;
    const surviving = parents ?? getDependencies(key, records);
    if (surviving.some(parent => removed.has(parent))) return true;
  }
  return false;
}

/** 受け付けと同じトランザクションで、全タブの未保存分と確認した削除範囲を照合する。 */
export function checkDeletionAdmission(saved: StorePartition, base: StoreSnapshot,
  records: LibraryRecords, confirmed?: LibraryItem): Diagnostic | undefined {
  const { current } = saved;
  if (current.owner === null || base.owner !== current.owner) return;
  if (!isItemRemoval(base, records, confirmed)) return;
  const removed = getDeletedScopes(base, records, confirmed);
  const changes = getWorkingChanges(saved);
  const related = getRelatedScopes(base, current, changes, removed);
  const ids = changes.filter(change => change.entries.some(({ key }) =>
    !change.guards?.includes(key) && related.has(getScope(key)))).map(change => change.id);
  if (ids.length) {
    const code = 'deletion-pending';
    return { code, path: ['pending', ...ids], reason: deletionMessages[code](ids) };
  }
  if (confirmed && !getLiveKeys(base).includes(recordKey(confirmed.kind, confirmed.id))) {
    return refuseStaleLibrary();
  }
  if (hasStaleMembership(base, current, records, removed, related)) return refuseStaleLibrary();
}
