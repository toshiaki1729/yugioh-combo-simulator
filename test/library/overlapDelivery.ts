import { expect, it } from 'vitest';
import { createLibraryClient, type SaveStatus } from '../../src/library';
import { canRetrySave, getChangeOutcome } from '../../src/library/saveStatus';
import { LocalStorageFailure } from '../../src/library/localFailure';
import {
  makeBarrier, offline, route, saved, seedAccount, selection, sending, watchClient, type Connect,
} from './overlap';
import { delayOneResult } from './overlapAdoption';
import { checkExport } from './syncScene';
import { checkFrozen, restoreFrozen } from './frozenInputs';
import { createTabs } from './tabDelivery';

export function testDelayedDelivery(connect: Connect) {
  it('R2 #7 C69/C73: two observer reads fail when a peer retry acknowledges X', async () => {
    const { owner, service, records, edit } = await seedAccount(connect);
    const { first, second, barrier } = createTabs();
    const blank = await first.store.consent(owner, 'writer', true);
    await first.store.commit(owner, 'writer', blank, records, selection, 'seed');
    await first.store.settle(owner, 'writer', 'seed', 'saved');
    const submitted: string[] = [];
    const retry = makeBarrier();
    let remaining = 0;
    const observer = watchClient({ ...second.store, async read(...args) {
      if (remaining) {
        remaining--;
        throw new Error('observer read failed');
      }
      return second.store.read(...args);
    } }, { async publish(_owner, change) {
      submitted.push(change.id);
      return { kind: 'failed', code: 'offline' };
    } }, 'observer');
    const writer = watchClient(first.store, { async publish(user, change) {
      submitted.push(change.id);
      await retry.hold();
      return service.publish(user, change);
    } }, 'writer');
    writer.show(await writer.client.open(owner));
    const initial = await observer.client.open(owner);
    const local = edit('route', 'X');
    const edited = barrier();
    observer.show(await observer.client.save(initial, local, selection));
    await observer.client.whenIdle();
    await edited();
    expect(observer.statuses.at(-1)).toEqual(offline);
    expect(writer.statuses.at(-1)).toEqual(offline);
    const dispatched = barrier();
    const attempt = writer.client.retry();
    await retry.entered;
    await dispatched();
    const settled = barrier();
    remaining = 2;
    retry.release();
    await attempt;
    await settled();
    expect(remaining).toBe(0);
    const frozen = checkFrozen(observer.memoryOnly, owner, local);
    expect(observer.client.failed()).toBe(true);
    expect(writer.statuses.at(-1)).toEqual(saved);
    expect(canRetrySave(writer.statuses.at(-1)!)).toBe(false);
    expect((await first.store.readShared(owner)).pending).toEqual([]);
    expect(await observer.client.retry()).toBe(false);
    await expect(observer.client.open(owner)).rejects.toBeInstanceOf(LocalStorageFailure);
    expect(await restoreFrozen(observer.memoryOnly, owner, local)).toEqual(frozen);
    expect(submitted).toEqual(['X', 'X']);
    const fresh = watchClient(second.store, service, 'observer');
    checkExport(await fresh.client.open(owner), local);
    expect(fresh.statuses.at(-1)).toEqual(saved);
    fresh.stop();
    writer.stop();
    observer.stop();
  });

  it.each(['foreign refusal', 'resume after acknowledgement', 'resume after quota'])(
    'C67 C69 round 2 #9: failed local read during %s', async path => {
      const { owner, service, records, edit } = await seedAccount(connect);
      const { first, second, barrier, drainReads } = createTabs();
      const blank = await first.store.consent(owner, 'author', true);
      await first.store.commit(owner, 'author', blank, records, blank.selection, 'seed');
      const base = await first.store.settle(owner, 'author', 'seed', 'saved');
      const foreign = await second.store.consent('A', 'peer', true);
      const pending = await second.store.commit('A', 'peer', foreign, records, selection, 'A1');
      await second.store.startPublication!('A', pending, () => {}, 'A1');
      const held = makeBarrier();
      const local = edit('route', 'X');
      const submitted: string[] = [];
      let shouldFail = false;
      const author = watchClient({ ...first.store, async read(...args) {
        if (!shouldFail) return first.store.read(...args);
        shouldFail = false;
        throw new Error('local read failed');
      } }, { async publish(user, change) {
        submitted.push(change.id);
        if (submitted.length === 1) return { kind: 'failed', code: 'offline' };
        await held.hold();
        return service.publish(user, change);
      } });
      const peer = watchClient(second.store, { async publish(user, change) {
        submitted.push(change.id);
        if (path === 'resume after quota') return { kind: 'failed', code: 'quota', definitive: true };
        return service.publish(user, change);
      } }, 'peer');
      await author.client.open(owner);
      await peer.client.open(owner);
      const initial = barrier();
      author.show(await author.client.save(base, local, selection));
      await author.client.whenIdle();
      await initial();
      function check(status: SaveStatus, retry: boolean) {
        expect(author.displayed().owner).toBe(owner);
        expect(author.displayed().revisions[route]).toBe('X');
        checkExport(author.displayed(), local);
        expect(author.statuses.at(-1)).toEqual(status);
        expect(canRetrySave(author.statuses.at(-1)!)).toBe(retry);
      }
      check(offline, true);
      expect(submitted).toEqual(['X']);
      if (path === 'foreign refusal') {
        const dispatched = barrier();
        const attempt = author.client.retry();
        await held.entered;
        await dispatched();
        check(sending, false);
        const before = author.statuses.length;
        const settled = barrier();
        shouldFail = true;
        await second.store.settle('A', 'peer', 'A1', 'quota', pending.pending[0]);
        await settled();
        expect(shouldFail).toBe(false);
        expect(getChangeOutcome(await first.store.readShared('A'), 'A1')).toBe('rejected');
        const whileHeld = author.statuses.slice(before);
        const finished = barrier();
        held.release();
        await attempt;
        await finished();
        for (const status of whileHeld) expect(status).toEqual(sending);
      } else {
        first.suspend();
        const settled = barrier();
        await peer.client.retry();
        await settled();
        expect(first.skipped()).toBeGreaterThan(0);
        check(offline, true);
        first.resume();
        shouldFail = true;
        await author.client.catchUp();
        await drainReads();
        expect(shouldFail).toBe(false);
      }
      const accepted = path !== 'resume after quota';
      const expected = accepted ? saved : { kind: 'unsaved', code: 'quota' } as const;
      check(expected, !accepted);
      expect(peer.statuses.at(-1)).toEqual(expected);
      expect(submitted).toEqual(['X', 'X']);
      const final = await first.store.readShared(owner);
      expect(final.pending.map(row => row.id)).toEqual(accepted ? [] : ['X']);
      expect(getChangeOutcome(final, 'X')).toBe(accepted ? 'acknowledged' : 'uncertain');
      expect(await service.isAcknowledged(owner, 'X')).toBe(accepted);
      author.stop();
      peer.stop();
    });

  it('a delayed catchUp read failure cannot replace the peer’s newer acknowledgement', async () => {
    const { owner, store, service, edit } = await seedAccount(connect);
    const read = makeBarrier();
    const submitted: string[] = [];
    let hold = false;
    const { client, statuses, show, displayed, stop, observeNextStatus } = watchClient({
      ...store,
      async read(...args) {
        const value = await store.read(...args);
        if (!hold) return value;
        hold = false;
        await read.hold();
        throw new Error('earlier status read failed');
      },
    }, { async publish(user, change) {
      submitted.push(change.id);
      await service.publish(user, change);
      return { kind: 'failed', code: 'offline' };
    } });
    const base = await client.open(owner);
    const local = edit('route', 'X');
    show(await client.save(base, local, selection));
    await client.whenIdle();
    expect(statuses.at(-1)).toEqual(offline);
    expect(canRetrySave(statuses.at(-1)!)).toBe(true);
    expect(getChangeOutcome(await store.readShared(owner), 'X')).toBe('uncertain');
    hold = true;
    const stale = client.catchUp();
    await read.entered;
    expect(await service.isAcknowledged(owner, 'X')).toBe(true);
    const notification = observeNextStatus();
    await store.settle(owner, 'writer', 'X', 'saved');
    expect(await notification).toEqual(saved);
    const shared = await store.readShared(owner);
    expect(shared.pending).toEqual([]);
    expect(getChangeOutcome(shared, 'X')).toBe('acknowledged');
    expect(statuses.at(-1)).toEqual(saved);
    const index = statuses.length;
    read.release();
    await stale;
    expect(submitted).toEqual(['X']);
    checkExport(displayed(), local);
    expect(displayed().owner).toBe(owner);
    expect(displayed().revisions[route]).toBe('X');
    expect(statuses.at(-1)).toEqual(saved);
    expect(canRetrySave(statuses.at(-1)!)).toBe(false);
    for (const status of statuses.slice(index)) expect(status).toEqual(saved);
    stop();
  });

  it('a delayed successful consent preserves a newer route selection', async () => {
    const { owner, store, service, records } = await seedAccount(connect);
    const { delayed, arm, result } = delayOneResult(store);
    const { client, statuses, stop } = watchClient(delayed, service);
    await client.open(owner);
    arm();
    const pending = client.consent(true);
    await result.entered;
    expect((await client.select(selection)).selection).toEqual(selection);
    result.release();
    const returned = await pending;
    expect(returned.selection).toEqual(selection);
    expect(statuses.at(-1)).toEqual(saved);
    expect(returned.pending).toEqual([]);
    checkExport(returned, records);
    expect((await client.open(owner)).selection).toEqual(selection);
    stop();
  });

  it('a delayed successful select validates the route on the surviving image after a peer deletion',
    async () => {
      const { owner, store, service, edit } = await seedAccount(connect);
      const { delayed, arm, result } = delayOneResult(store);
      const author = watchClient(delayed, service);
      const peer = watchClient(store, service, 'peer');
      await author.client.open(owner);
      arm();
      const pending = author.client.select(selection);
      await result.entered;
      const selected = await peer.client.open(owner);
      const remaining = edit('deletion', 'second');
      const deckOnly = { ...selection, routeId: null };
      const deleted = await peer.client.save(selected, remaining, deckOnly, { kind: 'route', id: 'route' });
      expect(deleted.refusal).toBeUndefined();
      await peer.client.whenIdle();
      expect(await service.isAcknowledged(owner, 'X')).toBe(true);
      result.release();
      const returned = await pending;
      checkExport(returned, remaining);
      expect(returned.selection).toEqual(deckOnly);
      expect(returned.selectionProblem?.code).toBe('selection-route-missing');
      expect(author.statuses.at(-1)).toEqual(saved);
      expect((await author.client.open(owner)).selection).toEqual(deckOnly);
      author.stop();
      peer.stop();
    });

  it('a failed status read after a successful local commit never claims an unsubmitted X is saved',
    async () => {
      const { owner, store, service, edit } = await seedAccount(connect);
      const statuses: SaveStatus[] = [];
      const submitted: string[] = [];
      let failNext = false;
      const client = createLibraryClient({
        store: { ...store, async read(...args) {
          if (!failNext) return store.read(...args);
          failNext = false;
          throw new Error('status read failed');
        } },
        clientId: 'author', createChangeId: () => 'X',
        onStatus: value => statuses.push(value),
        remote: { async publish(_user, change) {
          submitted.push(change.id);
          return { kind: 'failed', code: 'offline' };
        } },
      });
      const prior = await client.open(owner);
      statuses.length = 0;
      failNext = true;
      const local = edit('route', 'X');
      const result = await client.save(prior, local, selection);
      await client.whenIdle();
      checkExport(result, local);
      expect(result.revisions[route]).toBe('X');
      expect(statuses).not.toContainEqual(saved);
      expect(statuses.at(-1)).toEqual(offline);
      expect(canRetrySave(statuses.at(-1)!)).toBe(true);
      expect(submitted).toEqual(['X']);
      expect(await service.isAcknowledged(owner, 'X')).toBe(false);
    });

  it('a delayed retry read cannot reannounce sending after the peer settled X', async () => {
    const { owner, store, service, edit } = await seedAccount(connect);
    const submitted: string[] = [];
    const read = makeBarrier();
    let hold = false;
    const author = watchClient({ ...store, async readShared(user) {
      const shared = await store.readShared(user);
      if (hold) {
        hold = false;
        await read.hold();
      }
      return shared;
    } }, { async publish(_user, change) {
      submitted.push(change.id);
      return { kind: 'failed', code: 'offline' };
    } });
    const peer = watchClient(store, { publish(user, change) {
      submitted.push(change.id);
      return service.publish(user, change);
    } }, 'peer');
    const base = await author.client.open(owner);
    const local = edit('route', 'X');
    author.show(await author.client.save(base, local, selection));
    await author.client.whenIdle();
    expect(author.statuses.at(-1)).toEqual(offline);
    peer.show(await peer.client.open(owner));
    hold = true;
    const delayed = author.client.retry();
    await read.entered;
    await peer.client.retry();
    expect(author.statuses.at(-1)).toEqual(saved);
    const index = author.statuses.length;
    read.release();
    await delayed;
    for (const editor of [author, peer]) {
      checkExport(editor.displayed(), local);
      expect(editor.displayed().revisions[route]).toBe('X');
      expect(editor.statuses.at(-1)).toEqual(saved);
      expect(canRetrySave(editor.statuses.at(-1)!)).toBe(false);
      editor.stop();
    }
    expect(submitted).toEqual(['X', 'X']);
    expect(await service.isAcknowledged(owner, 'X')).toBe(true);
    for (const status of author.statuses.slice(index)) expect(status).toEqual(saved);
  });
}
