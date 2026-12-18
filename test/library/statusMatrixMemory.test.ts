import { expect, it } from 'vitest';
import {
  createLibraryClient, type LibraryStore, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { getLocalFailure, LocalStorageFailure } from '../../src/library/localFailure';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { createGate, checkAdoption } from './adoptionScene';
import { checkFrozen, expectInactive, restoreFrozen } from './frozenInputs';
import { startAccount } from './syncScene';

const operations = ['select', 'consent', 'save', 'removeConflict', 'loadWinner', 'refreshReceipts'];
const modes = ['same account', 'switch back', 'remount'];

for (const operation of ['select', 'consent']) {
  it.each([
    { review: 8, timing: 'before return' },
    { review: 8, timing: 'after return' },
    { review: 8, timing: 'after a newer edit' },
    { review: 9, timing: 'after a newer selection' },
    { review: 9, timing: 'after a selection on return' },
    { review: 9, timing: 'after selecting and clearing the selection' },
    { review: 9, timing: 'with only the selection from X' },
  ] as const)(
    `review $review #1: freezes accepted X after failed ${operation} when X fails $timing`,
    async ({ timing }) => {
      const { store, remote, base, edit } = await startAccount();
      const fallback = createGate();
      const commit = createGate();
      async function failFallback(): Promise<never> {
        await fallback.paused;
        throw new Error('storage unavailable');
      }
      const failing: LibraryStore = {
        ...store, select: failFallback, consent: failFallback,
        async commit() {
          await commit.paused;
          throw new Error('local write failure');
        },
      };
      const memoryOnly = new Map<string | null, StoreSnapshot>();
      const statuses: SaveStatus[] = [];
      const ids = ['X', 'Y'];
      const client = createLibraryClient({ store: failing, remote, memoryOnly,
        clientId: 'editor', createChangeId: () => ids.shift()!,
        onStatus: status => statuses.push(status) });
      const opened = await client.open('A');
      const first = operation === 'select' ? client.select(base.selection) : client.consent(true);
      const rename = edit('route', 'X');
      const chosen = { deckId: 'small', routeId: 'route', branchId: BASELINE_BRANCH_ID };
      const cleared = timing === 'after selecting and clearing the selection';
      const opensRoute = timing === 'with only the selection from X' || cleared;
      const selection = opensRoute ? chosen : base.selection;
      const saving = client.save(opened, rename, selection);
      fallback.release();
      await expect(first).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(client.failed()).toBe(true);
      const files = checkFrozen(memoryOnly, 'A', base.records, rename);
      if (timing === 'after a newer selection' || cleared) {
        await expect(client.select(chosen)).rejects.toBeInstanceOf(LocalStorageFailure);
        if (cleared) {
          await expect(client.select(base.selection)).rejects.toBeInstanceOf(LocalStorageFailure);
        }
      }
      checkAdoption(await client.open('B'), {}, statuses, { kind: 'localOnly' });
      expect(client.failed()).toBe(false);
      expect(getLocalFailure(memoryOnly, 'B')).toBeUndefined();

      const newer = edit('route', 'Y');
      const returned = timing === 'after return' || timing === 'after a newer edit'
        || timing === 'after a selection on return';
      if (returned) {
        await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
        if (timing === 'after a newer edit') {
          await expectInactive(client.save(opened, newer, base.selection));
        } else if (timing === 'after a selection on return') {
          await expectInactive(client.select(chosen));
        }
      }
      const prior = statuses.length;
      commit.release();
      await expectInactive(saving);
      expect(statuses).toHaveLength(prior);
      if (returned) {
        checkAdoption(await client.open('B'), {}, statuses, { kind: 'localOnly' });
      }
      await expect(client.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, 'A', base.records, rename)).toEqual(files);
      expect(ids).toEqual(['Y']);
      expect(await store.readShared('A')).toEqual(base);
      expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
    });
}

for (const path of operations) {
  it.each(modes)(`review 5 #1: a late ${path} failure keeps admitted renames frozen (%s)`,
    async mode => {
      const { store, remote, base, edit } = await startAccount();
      const started = createGate();
      const finish = createGate();
      async function fail(): Promise<never> {
        started.release();
        await finish.paused;
        throw new Error('storage unavailable');
      }
      let isFirstCommit = true;
      const failing: LibraryStore = {
        ...store, select: fail, consent: fail, reconcile: fail, removeConflict: fail,
        async commit() {
          if (path === 'save' && isFirstCommit) {
            isFirstCommit = false;
            return fail();
          }
          throw new Error('volatile');
        },
      };
      const memoryOnly = new Map<string | null, StoreSnapshot>();
      const statuses: SaveStatus[] = [];
      let next = 0;
      const create = () => createLibraryClient({ store: failing, remote, memoryOnly,
        clientId: 'editor', createChangeId: () => 'rename-' + ++next,
        onStatus: status => statuses.push(status) });
      const original = create();
      const opened = await original.open('A');
      const old = edit('route', 'old');
      async function delayed() {
        switch (path) {
          case 'select': return original.select(base.selection);
          case 'consent': return original.consent(false);
          case 'save': return original.save(opened, old, base.selection);
          case 'removeConflict': return original.removeConflict('older');
          case 'loadWinner': return original.loadWinner();
          case 'refreshReceipts': return original.refreshReceipts();
        }
      }
      const pending = delayed();
      await started.paused;
      const first = edit('route', 'rename 1');
      const second = edit('route', 'rename 2');
      await expect(original.save(opened, first, base.selection)).rejects
        .toBeInstanceOf(LocalStorageFailure);
      expect(original.failed()).toBe(true);
      const expected = path === 'save' ? [base.records, first, old] : [base.records, first];
      const files = checkFrozen(memoryOnly, 'A', ...expected);
      let editor = original;
      if (mode !== 'same account') {
        if (mode === 'remount') {
          editor.close();
          editor = create();
        }
        checkAdoption(await editor.open('B'), {}, statuses, { kind: 'localOnly' });
        await expect(editor.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
      }
      await expectInactive(editor.save(opened, second, base.selection));
      const before = statuses.length;
      finish.release();
      await expectInactive(pending);
      expect(statuses).toHaveLength(before);
      checkAdoption(await editor.open('B'), {}, statuses, { kind: 'localOnly' });
      expect(editor.failed()).toBe(false);
      await expect(editor.open('A')).rejects.toBeInstanceOf(LocalStorageFailure);
      expect(await restoreFrozen(memoryOnly, 'A', ...expected)).toEqual(files);
      expect(next).toBe(path === 'save' ? 2 : 1);
      expect((await store.readShared('A')).records).toEqual(base.records);
      expect(remote.requests.map(request => request.change.id)).toEqual(['tab-1']);
    });
}
