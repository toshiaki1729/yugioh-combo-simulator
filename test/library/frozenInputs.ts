import { expect } from 'vitest';
import {
  applyLibraryImport, createMemoryStore, exportLibrary, InactiveOwnerError, parseLibraryExport,
  type LibraryRecords, type StoreOwner, type StoreSnapshot,
} from '../../src/library';
import { getLocalFailure, LocalStorageFailure } from '../../src/library/localFailure';
import { valueOf } from '../core/helpers/branchRoute';
import { setupClient } from './syncScene';

type Buffer = Map<StoreOwner, StoreSnapshot>;

// 切り替え前に始めた呼び出しからは、元の利用者のデータを返さない。
export async function expectInactive(operation: Promise<unknown>) {
  const reason = await operation.then(() => undefined, error => error);
  expect(reason instanceof InactiveOwnerError || reason instanceof LocalStorageFailure).toBe(true);
}

// 保存失敗後は時系列を組み直さない。各ファイル単独で、入力時の原文が揃っているかを調べる。
export function checkFrozen(buffer: Buffer, owner: StoreOwner, ...expected: LibraryRecords[]) {
  const failure = getLocalFailure(buffer, owner);
  expect(failure).toBeDefined();
  const files = failure!.files.map(({ records }) =>
    valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: 'now' })));
  const restored = files.map(file => valueOf(parseLibraryExport(file)).records);
  expect(restored).toHaveLength(expected.length);
  expect(restored).toEqual(expect.arrayContaining(expected));
  return files;
}

export async function restoreFrozen(buffer: Buffer, owner: StoreOwner, ...expected: LibraryRecords[]) {
  const files = checkFrozen(buffer, owner, ...expected);
  for (const file of files) {
    const incoming = valueOf(parseLibraryExport(file)).records;
    const store = createMemoryStore();
    const { client } = setupClient(store);
    const blank = await client.open(null);
    expect(blank.records).toEqual({});
    const imported = valueOf(applyLibraryImport(blank.records, incoming));
    const saved = await client.save(blank, imported, blank.selection);
    expect(saved.refusal).toBeUndefined();
    client.close();
    const reloaded = await setupClient(store).client.open(null);
    expect(reloaded.records).toEqual(incoming);
  }
  return files;
}
