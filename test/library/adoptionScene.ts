import { expect } from 'vitest';
import { type LibraryRecords, type SaveStatus, type StoreSnapshot } from '../../src/library';
import { checkExport } from './syncScene';

export function createGate() {
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  return { paused, release };
}

export function checkAdoption(snapshot: StoreSnapshot, expected: LibraryRecords,
  statuses: SaveStatus[], status: SaveStatus) {
  checkExport(snapshot, expected);
  // SaveNotice の再試行の可否を含む状態全体を照合する。
  expect(statuses.at(-1)).toEqual(status);
}
