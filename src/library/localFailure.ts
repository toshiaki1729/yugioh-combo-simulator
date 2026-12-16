import { matchesRecord } from '../core';
import type { LibraryRecords } from './records';
import type { CopyList, LibraryStore, StoreOwner, StoreSnapshot } from './store';
import { guardStorage, type GuardedStore } from './storageGuard';

interface ExportFile {
  id?: string;
  kind: 'working' | 'input' | 'copy' | 'pending';
  records: LibraryRecords;
}

interface OwnerContent {
  working?: LibraryRecords;
  inputs: Set<ExportFile>;
  copies: ExportFile[];
  failure?: { files: ExportFile[] };
}

interface TabContent {
  owners: Map<StoreOwner, OwnerContent>;
  stores: WeakMap<LibraryStore, GuardedStore>;
  listeners: Set<() => void>;
}

// 認証や編集画面が作り直されても、このページを閉じるまでは同じ控えを使う。
const content = Symbol();
type Tab = Map<StoreOwner, StoreSnapshot> & { [content]?: TabContent };

function tabContent(tab: Tab): TabContent {
  return tab[content] ??= { owners: new Map(), stores: new WeakMap(), listeners: new Set() };
}

function ownerContent(tab: Tab, owner: StoreOwner) {
  const { owners } = tabContent(tab);
  let state = owners.get(owner);
  if (!state) {
    state = { inputs: new Set(), copies: [] };
    owners.set(owner, state);
  }
  return state;
}

/** 失敗した区画では、再読み込みまで新しい操作を受け付けない。 */
export class LocalStorageFailure extends Error {
  constructor(readonly owner: StoreOwner) {
    super('local-storage-failure');
  }
}

/** 所有者を切り替えた後も、その人の控えだけを返す。 */
export function getLocalFailure(tab: Tab, owner: StoreOwner) {
  return tabContent(tab).owners.get(owner)?.failure;
}

/** 書き込み中の入力も、失敗時の控えと同じくページを離れると失われる。 */
export function shouldKeepPage(tab: Tab) {
  return [...tabContent(tab).owners.values()]
    .some(state => !!state.failure || state.inputs.size > 0);
}

/** 同じ区画では最初の失敗時に一度だけ通知する。 */
export function watchLocalFailures(tab: Tab, listener: () => void) {
  const { listeners } = tabContent(tab);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 画面に採用した原文だけを残し、送信対象を調べるための読み取りとは分ける。 */
export function installWorking(tab: Tab, owner: StoreOwner, records: LibraryRecords,
  revisions?: StoreSnapshot['revisions']) {
  const state = ownerContent(tab, owner);
  if (state.failure) return;
  state.working = records;
  // 所有者の切り替え後に保存結果を開いた場合も、別のタブが書いた同じ内容とは区別する。
  if (!revisions || !state.inputs.size) return;
  const installed = new Set(Object.values(revisions));
  for (const input of state.inputs) {
    if (input.id && installed.has(input.id) && matchesRecord(input.records, records)) {
      state.inputs.delete(input);
    }
  }
}

/** 端末への書き込みを待つ間も、受け付けた入力をそのまま書き出せるようにする。 */
export function captureInput(tab: Tab, owner: StoreOwner, records: LibraryRecords, id?: string) {
  const state = ownerContent(tab, owner);
  if (state.failure) throw new LocalStorageFailure(owner);
  const input: ExportFile = { kind: 'input', records, id };
  state.inputs.add(input);
  return () => { state.inputs.delete(input); };
}

/** 画面から書き出せる控えも、端末を読み直さず復元できるように残す。 */
export function installCopies(tab: Tab, owner: StoreOwner,
  list: Pick<CopyList, 'copies' | 'pending'>, pendingIds: readonly string[]) {
  const state = ownerContent(tab, owner);
  if (state.failure) return;
  // 控えだけを照会したときも、以前に提示した送信待ちの原文は完了まで残す。
  const waiting = new Set(pendingIds);
  for (const { id } of [...list.copies, ...list.pending]) waiting.delete(id);
  state.copies = [
    ...state.copies.filter(file => file.kind === 'pending' && file.id && waiting.has(file.id)),
    ...list.copies.map(({ id, records }) => ({ kind: 'copy' as const, id, records })),
    ...list.pending.map(({ id, records }) => ({ kind: 'pending' as const, id, records })),
  ];
}

/** 一覧の再取得を待たず、削除を確認した控えを外す。 */
export function discardCopy(tab: Tab, owner: StoreOwner, id: string) {
  const state = ownerContent(tab, owner);
  if (!state.failure) state.copies = state.copies.filter(file => file.id !== id);
}

/** 競合する版や独立した入力は、上限を超えないよう別々の原文のまま固定する。 */
export function failLocalStorage(tab: Tab, owner: StoreOwner) {
  const state = ownerContent(tab, owner);
  if (state.failure) return;
  const candidates = [...state.inputs].reverse();
  if (state.working) candidates.push({ kind: 'working', records: state.working });
  const files: ExportFile[] = [];
  for (const file of [...candidates, ...state.copies]) {
    if (!files.some(other => matchesRecord(other.records, file.records))) files.push(file);
  }
  state.failure = { files };
  for (const listener of tabContent(tab).listeners) listener();
}

/** 編集画面と認証処理が同じタブで同じ保存先を使う場合、失敗の判定を共有する。 */
export function storageForTab(tab: Tab, store: LibraryStore) {
  const { stores } = tabContent(tab);
  const existing = stores.get(store);
  if (existing) return existing;
  const guarded = guardStorage(store, owner => {
    if (getLocalFailure(tab, owner)) throw new LocalStorageFailure(owner);
  }, owner => {
    failLocalStorage(tab, owner);
    throw new LocalStorageFailure(owner);
  });
  stores.set(store, guarded);
  stores.set(guarded, guarded);
  return guarded;
}
