import { expect, it } from 'vitest';
import {
  createLibraryClient, type LibraryStore, type SaveStatus,
} from '../../src/library';
import { LocalStorageFailure } from '../../src/library/localFailure';
import { createGate } from './adoptionScene';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { adapters, createAdapter } from './localFailureScene';
import { type Connect, prepareRecovery } from './recoveryBoundaryScene';

export function testDispatchBoundary(connect: Connect) {
  for (const adapter of adapters) {
    it.each(['before', 'after'] as const)(
      `local failure: ${adapter} fails %s X dispatch and never starts queued work`,
      async timing => {
        const raw = createAdapter(adapter);
        const { owner, queue, submitted, edit, selection, remote, base }
          = await prepareRecovery(connect, raw);
        const pending = await queue();
        const entered = createGate();
        const gate = createGate();
        const memoryOnly = new Map();
        const statuses: SaveStatus[] = [];
        const store: LibraryStore = { ...raw,
          async startPublication(...args) {
            if (timing === 'before') {
              entered.release();
              await gate.paused;
            }
            return raw.startPublication!(...args);
          },
          async select() { throw new Error('unwritable'); },
        };
        const client = createLibraryClient({ clientId: 'writer', store, memoryOnly,
          createChangeId: () => 'Y', onStatus: status => statuses.push(status),
          remote: { ...remote, async publish(user, change) {
            const result = await remote.publish(user, change);
            entered.release();
            await gate.paused;
            return result;
          } },
        });
        const snapshot = await client.open(owner);
        const retry = client.retry();
        await entered.paused;
        const requests = timing === 'before' ? [] : ['X'];
        expect(submitted).toEqual(requests);
        const expected = [pending.records];
        if (timing === 'after') {
          const saved = await client.save(snapshot, edit('route', 'Y'), selection);
          expect(saved.records).toEqual(edit('route', 'Y'));
          const offered = await client.readCopies();
          expect(offered.pending.map(row => row.id)).toEqual(['X', 'Y']);
          expected.push(saved.records);
        }
        await expect(client.select(selection)).rejects.toBeInstanceOf(LocalStorageFailure);
        const frozen = checkFrozen(memoryOnly, owner, ...expected);
        const count = statuses.length;
        gate.release();
        await retry;
        await client.whenIdle();
        expect(statuses).toHaveLength(count);
        expect(submitted).toEqual(requests);
        expect(await restoreFrozen(memoryOnly, owner, ...expected)).toEqual(frozen);
        expect(await remote.isAcknowledged(owner, 'Y')).toBe(false);
        expect(await remote.isAcknowledged(owner, 'X')).toBe(timing === 'after');
        const published = await remote.read(owner);
        if (published.kind !== 'loaded') throw new Error(published.code);
        expect(published.image.records).toEqual(timing === 'before' ? base.records : pending.records);
        client.close();
        const fresh = createLibraryClient({ clientId: 'writer', store: raw, remote,
          createChangeId: () => 'unused' });
        const restored = await fresh.open(owner);
        expect(restored.records).toEqual(expected.at(-1));
        expect(restored.pending.map(row => row.id)).toEqual(timing === 'before' ? ['X'] : ['X', 'Y']);
        const receipt = await fresh.refreshReceipts();
        if (receipt.kind !== 'loaded') throw new Error(receipt.code);
        expect(receipt.snapshot.pending.map(row => row.id)).toEqual(timing === 'before' ? ['X'] : ['Y']);
        expect(receipt.snapshot.records).toEqual(expected.at(-1));
        expect(submitted).toEqual(requests);
        fresh.close();
      });
  }
}
