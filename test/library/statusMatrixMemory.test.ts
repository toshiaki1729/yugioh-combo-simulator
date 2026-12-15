import { expect, it } from 'vitest';
import {
  createLibraryClient, InactiveOwnerError, type LibraryStore, type SaveStatus, type StoreSnapshot,
} from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { createGate, checkAdoption } from './adoptionScene';
import { startAccount } from './syncScene';

const operations = ['select', 'consent', 'save', 'removeConflict', 'loadWinner', 'refreshReceipts'];
const modes = ['same account', 'switch back', 'remount'];
const memory = { kind: 'memoryOnly' } as const;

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
    `review $review #1: keeps the latest edit after a failed ${operation} when X fails $timing`,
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
      checkAdoption(await first, base.records, statuses, memory);
      expect(memoryOnly.get('A')?.pending).toEqual([]);
      let expectedSelection = selection;
      if (timing === 'after a newer selection' || cleared) {
        const selected = await client.select(chosen);
        checkAdoption(selected, base.records, statuses, memory);
        expect(selected.selection).toEqual(chosen);
        expectedSelection = chosen;
        if (cleared) {
          expect((await client.select(base.selection)).selection).toEqual(base.selection);
          expectedSelection = base.selection;
        }
      }
      checkAdoption(await client.open('B'), {}, statuses, { kind: 'localOnly' });

      const newer = edit('route', 'Y');
      const returned = timing === 'after return' || timing === 'after a newer edit'
        || timing === 'after a selection on return';
      if (returned) {
        const sampled = await client.open('A');
        checkAdoption(sampled, base.records, statuses, memory);
        if (timing === 'after a newer edit') {
          checkAdoption(await client.save(sampled, newer, base.selection), newer, statuses, memory);
        } else if (timing === 'after a selection on return') {
          checkAdoption(await client.select(chosen), base.records, statuses, memory);
          expectedSelection = chosen;
        }
      }
      const prior = statuses.length;
      commit.release();
      await expect(saving).rejects.toBeInstanceOf(InactiveOwnerError);
      expect(statuses).toHaveLength(prior);
      const id = timing === 'after a newer edit' ? 'Y' : 'X';
      expect(memoryOnly.get('A')?.pending.map(change => change.id)).toEqual([id]);
      if (returned) {
        checkAdoption(await client.open('B'), {}, statuses, { kind: 'localOnly' });
      }
      const restored = await client.open('A');
      checkAdoption(restored, id === 'X' ? rename : newer, statuses, memory);
      expect(restored.selection).toEqual(expectedSelection);
      expect(restored.pending.map(change => change.id)).toEqual([id]);
      expect(getChangeOutcome(restored, id)).toBe('unsubmitted');
      expect(canRetrySave(statuses.at(-1)!)).toBe(false);
      expect(await store.readShared('A')).toEqual(base);
      expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
    });
}

for (const path of operations) {
  it.each(modes)(`review 5 #1: a late ${path} failure preserves the second volatile rename (%s)`,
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
      async function delayed() {
        switch (path) {
          case 'select': return original.select(base.selection);
          case 'consent': return original.consent(false);
          case 'save': return original.save(opened, edit('route', 'old'), base.selection);
          case 'removeConflict': return original.removeConflict('older');
          case 'loadWinner': return original.loadWinner();
          case 'refreshReceipts': return original.refreshReceipts();
        }
      }
      const pending = delayed().catch(error => {
        if (path === 'removeConflict' && !(error instanceof InactiveOwnerError)) {
          expect(error.message).toBe('storage unavailable');
        } else expect(error).toBeInstanceOf(InactiveOwnerError);
      });
      await started.paused;
      const first = edit('route', 'rename 1');
      const second = edit('route', 'rename 2');
      let view = await original.save(opened, first, base.selection);
      checkAdoption(view, first, statuses, memory);
      let editor = original;
      if (mode !== 'same account') {
        if (mode === 'remount') {
          editor.close();
          editor = create();
        }
        checkAdoption(await editor.open('B'), {}, statuses, { kind: 'localOnly' });
        view = await editor.open('A');
        checkAdoption(view, first, statuses, memory);
      }
      const latest = await editor.save(view, second, base.selection);
      checkAdoption(latest, second, statuses, memory);
      const before = statuses.length;
      finish.release();
      await pending;
      expect(statuses.slice(before).every(status => status.kind === 'memoryOnly')).toBe(true);
      checkAdoption(await editor.open('B'), {}, statuses, { kind: 'localOnly' });
      const restored = await editor.open('A');
      checkAdoption(restored, second, statuses, memory);
      expect(canRetrySave(statuses.at(-1)!)).toBe(false);
      expect(restored.pending).toEqual(latest.pending);
      expect(restored.pending).toHaveLength(2);
      for (const change of restored.pending) {
        expect(getChangeOutcome(restored, change.id)).toBe('unsubmitted');
        expect(await remote.isAcknowledged('A', change.id)).toBe(false);
      }
      expect((await store.readShared('A')).records).toEqual(base.records);
      expect(remote.requests.map(request => request.change.id)).toEqual(['tab-1']);
    });
}
