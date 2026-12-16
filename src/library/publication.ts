import { decodeRecord } from './decodeRecord';
import { readLibrary } from './readLibrary';
import { getRecordRoute, getScope, readRecordKey, recordKey, type LibraryRecords }
  from './records';
import type { PendingChange, StoreSnapshot } from './store';
import { checkDeletion, getDependencies } from './publicationPlan';
import { checkLibrarySize } from './storeChanges';

export { getDependencies };

/** 欠落した文書も削除済みの記録も、公開された版は失わない。 */
export interface RemoteImage {
  records: LibraryRecords;
  revisions: Readonly<Record<string, string>>;
  editRevisions?: Readonly<Record<string, string>>;
  missing: readonly string[];
  parents?: Readonly<Record<string, readonly string[]>>;
}

function hasUnreadableValue(key: string, value: string) {
  const row = decodeRecord(key, value);
  if (!row.ok) return true;
  return row.value.kind === 'node'
    && (!row.value.value.executable.ok || !row.value.value.historical.ok);
}

/** 変更時の原文を調べる。後から同じ記録を上書きできても、先の変更は送らない。 */
export function hasDamage(change: PendingChange, records: LibraryRecords,
  preserved = readLibrary(records).preserved, deleted = new Set<string>(),
  missing: readonly string[] = []) {
  if (change.isSuspended) return true;
  return change.entries.some(({ key, value }) => {
    const route = getRecordRoute(key);
    if (route !== undefined) {
      const header = recordKey('route', route);
      if (Object.hasOwn(preserved, header)) return true;
      if (value !== null && !Object.hasOwn(records, header) && !deleted.has(header)) return true;
    }
    if (value === null) return false;
    if (Object.hasOwn(preserved, key) || missing.includes(key)) return true;
    if (hasUnreadableValue(key, value)) return true;
    const values = { [key]: value };
    return getDependencies(key, values).some(parent => !deleted.has(parent)
      && (!Object.hasOwn(records, parent) || hasUnreadableValue(parent, records[parent])));
  });
}

/** 受領済みの ID を先に照合し、ここで検査した公開版が動いていない場合だけ書き換える。 */
export function checkPublication(image: RemoteImage, change: PendingChange) {
  const checks = [...change.entries, ...change.dependencies ?? []];
  if (checks.some(row => (image.revisions[row.key] ?? null) !== row.baseRevision)) {
    return 'conflict';
  }
  const deletion = checkDeletion(image, change);
  if (deletion) return deletion;
  const records = { ...image.records };
  const old = readLibrary(records);
  for (const { key, value } of change.entries) {
    if (value === null) {
      delete records[key];
      continue;
    }
    const header = getScope(key);
    if (image.missing.includes(key) || image.missing.includes(header)
      || Object.hasOwn(old.preserved, header)) return 'damaged';
    records[key] = value;
  }
  if (checkLibrarySize(records)) return 'quota';
  const next = readLibrary(records);
  if (hasDamage(change, records, next.preserved)) return 'damaged';
  if (change.entries.some(({ key, value }) => value !== null
    && Object.hasOwn(next.preserved, key))) return 'damaged';
  return 'ok';
}

// ルート作成時に照合のためだけに含めたデッキは、保留しても内容は変わらない。
function skipChecks(change: PendingChange, skipped: Map<string, string | null>) {
  if (!skipped.size) return change;
  const entries = change.entries.map(entry => {
    const key = JSON.stringify([entry.key, entry.baseRevision]);
    return skipped.has(key) ? { ...entry, baseRevision: skipped.get(key)! } : entry;
  });
  return { ...change, entries };
}

/** 以降の変更に置き換わった原文も、保留した変更ごとに書き出せる。 */
export function getHeldChanges({ pending, records, missing }: StoreSnapshot) {
  const { preserved } = readLibrary(records);
  return pending.filter(change => change.error === 'damaged'
    || hasDamage(change, records, preserved, undefined, missing)).map(({ id, entries }) => {
    const values = entries.flatMap(({ key, value }) => value === null ? [] : [[key, value]]);
    return { id, records: Object.fromEntries(values) as LibraryRecords };
  });
}

/** 保留した記録とその依存先は追い越さず、ほかのルートだけを公開できる。 */
export function findUpload(snapshot: StoreSnapshot, shouldRetry: boolean, tried: Set<string>) {
  if (!snapshot.pending.length) return;
  const blocked = new Set<string>();
  const skipped = new Map<string, string | null>();
  const { records } = snapshot;
  const { preserved } = readLibrary(records);
  const deleted = new Set(snapshot.pending.flatMap(row =>
    row.entries.filter(entry => entry.value === null).map(entry => entry.key)));
  for (const queued of snapshot.pending) {
    const change = skipChecks(queued, skipped);
    const needsImage = snapshot.imagePendingIds?.includes(change.id);
    const damaged = !needsImage && hasDamage(change, records, preserved, deleted, snapshot.missing);
    const waiting = change.entries.some(({ key, value }) => {
      const header = getScope(key);
      if (blocked.has(key)) return true;
      if (blocked.has(header)) return true;
      const source = key === header && value !== null ? { [key]: value } : records;
      return getDependencies(header, source).some(parent => blocked.has(parent));
    });
    if (!waiting && !damaged && !tried.has(change.id) && change.error !== 'conflict'
      && !needsImage
      && (!change.error || shouldRetry)) return change;
    for (const { key, baseRevision, value } of change.entries) {
      if (change.error === 'conflict' && change.guards?.includes(key)) continue;
      const isPin = readRecordKey(key)?.kind === 'deckVersion'
        && value !== null && value === records[key] && !hasUnreadableValue(key, value);
      if (damaged && (change.guards?.includes(key) || isPin)) {
        skipped.set(JSON.stringify([key, change.id]), baseRevision);
        continue;
      }
      blocked.add(key);
      const id = getRecordRoute(key);
      if (id !== undefined) blocked.add(recordKey('route', id));
    }
  }
}
