import { decodeRecord } from './decodeRecord';
import type { LibraryItem } from './operations';
import { readLibrary } from './readLibrary';
import { getRecordRoute, getScope, readRecordKey, recordKey, type LibraryRecords }
  from './records';
import type { RemoteImage } from './publication';
import type { PendingChange, StoreSnapshot } from './store';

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

/** 構築の版は、同じデッキの別の初手に使った版と区別する。 */
export function getDependencies(key: string, records: LibraryRecords) {
  const parent = getParent(key, records);
  if (!parent) return [];
  const row = decodeRecord(key, records[key]);
  if (!row.ok || row.value.kind !== 'route') return [parent];
  const { opening, deckVersionId } = row.value.value;
  return [parent, recordKey('deckVersion', opening.deck.deckId,
    deckVersionId ?? opening.deck.revision)];
}

/** 追加・更新・削除で原文が変わった記録を返す。 */
export function changedKeys(before: LibraryRecords, after: LibraryRecords) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => before[key] !== after[key]);
}

/** 欠落した見出しの所属先は索引に残し、削除済みの参照は取り除く。 */
export function updateParents(base: Pick<StoreSnapshot, 'parents'>, records: LibraryRecords,
  entries: PendingChange['entries']) {
  const parents = { ...base.parents };
  for (const { key, value } of entries) {
    if (getScope(key) !== key) continue;
    if (value === null) delete parents[key];
    else parents[key] = getDependencies(key, records);
  }
  return parents;
}

/** 本文を読めないルートの所属先は、ダウンロード時の索引で判別する。 */
export function getDeletedScopes(base: StoreSnapshot, after: LibraryRecords,
  confirmed?: LibraryItem) {
  const keys = [...Object.keys(base.records), ...base.missing ?? []];
  const deleted = new Set<string>();
  if (confirmed) deleted.add(recordKey(confirmed.kind, confirmed.id));
  for (const key of Object.keys(base.records)) {
    if (Object.hasOwn(after, key)) continue;
    const kind = readRecordKey(key)?.kind;
    if (kind === 'deck' || kind === 'route' || kind === 'environment') deleted.add(key);
  }
  if (!deleted.size) return deleted;
  for (const key of keys) {
    const address = readRecordKey(key);
    if (address?.kind === 'deckVersion' && deleted.has(recordKey('deck', address.scope))) {
      deleted.add(key);
    }
    if (address?.kind !== 'route') continue;
    const parents = base.parents?.[key] ?? getDependencies(key, base.records);
    if (parents.some(parent => deleted.has(parent))) deleted.add(key);
  }
  return deleted;
}

/** デッキの削除時は、読み込めずに原文だけ保管されているルートも対象にする。 */
export function expandDeletion(base: StoreSnapshot, after: LibraryRecords,
  confirmed?: LibraryItem): LibraryRecords {
  const deleted = getDeletedScopes(base, after, confirmed);
  if (!deleted.size) return after;
  return Object.fromEntries(Object.entries(after).filter(([key]) => !deleted.has(getScope(key))));
}

/** 公開済みの参照元を残す削除は拒否する。読めない本文でも所属先と版が必要。 */
export function checkDeletion(image: RemoteImage, change: PendingChange) {
  const edits = new Map(change.entries.map(entry => [entry.key, entry.value]));
  const removed = new Set(change.entries.filter(row => row.value === null).map(row => row.key));
  if (!removed.size) return;
  const keys = new Set([...Object.keys(image.records), ...image.missing, ...edits.keys()]);
  for (const key of keys) {
    const entry = edits.get(key);
    if (entry === null) continue;
    const header = getScope(key);
    if (removed.has(header)) return 'conflict';
    if (key !== header) continue;
    const parents = entry === undefined ? image.parents?.[key] : undefined;
    const source = entry === undefined ? image.records : { [key]: entry };
    if (!parents && !decodeRecord(key, source[key]).ok) {
      const child = readRecordKey(key)?.kind;
      if (child === 'deck' || child === 'route') return 'damaged';
    }
    const dependencies = parents ?? getDependencies(key, source);
    if (dependencies.some(parent => removed.has(parent))) return 'conflict';
  }
}

/** 取り込みは一括で保存し、送信だけは破損したルートごとに分ける。 */
export function planPublication(base: StoreSnapshot, after: LibraryRecords,
  confirmed?: LibraryItem) {
  const before = base.records;
  const keys = changedKeys(before, after);
  const deleted = getDeletedScopes(base, after, confirmed);
  for (const key of base.missing ?? []) {
    if (deleted.has(getScope(key))) keys.push(key);
  }
  if (!keys.length) return [];
  const created = new Set<string>();
  for (const key of keys) {
    if (Object.hasOwn(before, key) || !Object.hasOwn(after, key)) continue;
    const address = readRecordKey(key);
    if (address?.kind === 'route') created.add(address.id);
  }
  if (!created.size) return [keys];
  const publish = new Set<string>();
  const held = new Map<string, string[]>();
  const { preserved } = readLibrary(after);
  const waiting = new Set(base.pending.map(change => change.id));
  for (const id of created) {
    const key = recordKey('route', id);
    if (Object.hasOwn(preserved, key)) {
      held.set(id, []);
      continue;
    }
    // 先にルートが公開されたときも、古い版に基づくデッキ削除を拒めるようにする。
    const [parent, pin] = getDependencies(key, after);
    if (parent) publish.add(parent);
    // 未公開の構築を使い回す初手は、先のルートが保留でもこの構築を公開できる。
    if (pin && base.owner !== null && waiting.has(base.revisions[pin])) publish.add(pin);
  }
  for (const key of keys) {
    const route = getRecordRoute(key);
    const group = route === undefined ? undefined : held.get(route);
    if (group) group.push(key);
    else publish.add(key);
  }
  return [[...publish], ...held.values()].filter(group => group.length);
}
