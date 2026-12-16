import { IDBObjectStore } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { getChangeOutcome } from '../../src/library/saveStatus';
import { prepareDispatch } from './durableDispatchScene';
import { makeBarrier, watchClient } from './overlap';
import { prepareRecovery } from './recoveryBoundaryScene';
import { checkExport, FakeRemote, setupClient } from './syncScene';
import { createTabs } from './tabDelivery';

// 最初のタブだけが処理中で、予約を確定した通知を受け取るのが遅れる。
function delayReservationCompletion() {
  const held = makeBarrier();
  const put = IDBObjectStore.prototype.put;
  const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
    function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key);
      request.onsuccess = () => {
        const transaction = this.transaction;
        const complete = transaction.oncomplete!;
        transaction.oncomplete = async event => {
          await held.hold();
          complete.call(transaction, event);
        };
      };
      return request;
    });
  onTestFinished(() => {
    held.release();
    write.mockRestore();
  });
  return held;
}

it.each(['expired', 'offline'] as const)(
  'T140 R1 #1: a late quota reply cannot replace %s when the first reservation resumes last',
  async reason => {
    const { first, second, barrier } = createTabs();
    const { owner, queue } = await prepareRecovery(() => new FakeRemote(), first.store);
    const local = await queue();
    const quota = makeBarrier();
    const sent: string[] = [];
    const writer = watchClient(first.store, { async publish(_owner, change) {
      sent.push('writer:' + change.id);
      if (reason === 'offline') return { kind: 'failed', code: reason };
      return { kind: 'failed', code: reason, definitive: true };
    } });
    const peer = watchClient(second.store, { async publish(_owner, change) {
      sent.push('peer:' + change.id);
      await quota.hold();
      return { kind: 'failed', code: 'quota', definitive: true };
    } }, 'peer');
    onTestFinished(writer.stop);
    onTestFinished(peer.stop);
    onTestFinished(quota.release);
    writer.show(await writer.client.open(owner));
    peer.show(await peer.client.open(owner));
    const reserved = delayReservationCompletion();
    const published = barrier();
    const delayed = writer.client.retry();
    await reserved.entered;
    expect((await second.store.readShared(owner)).submittedIds).toEqual(['X']);
    expect(sent).toEqual([]);
    const older = peer.client.retry();
    await quota.entered;
    expect(sent).toEqual(['peer:X']);
    reserved.release();
    // 追い越された予約を取り消し、新たな再試行で 2 回目の送信を行う。
    expect(await delayed).toBe(false);
    expect(sent).toEqual(['peer:X']);
    expect(getChangeOutcome(await first.store.readShared(owner), 'X')).toBe('uncertain');
    expect(await writer.client.retry()).toBe(true);
    await published();
    expect(sent).toEqual(['peer:X', 'writer:X']);
    const status = { kind: 'unsaved', code: reason };
    expect(writer.statuses.at(-1)).toEqual(status);
    expect((await first.store.readShared(owner)).pending[0].error).toBe(reason);

    const settled = barrier();
    quota.release();
    expect(await older).toBe(true);
    await settled();
    const shared = await second.store.readShared(owner);
    expect(shared.pending).toMatchObject([{ id: 'X', error: reason }]);
    expect(writer.statuses.at(-1)).toEqual(status);
    expect(peer.statuses.at(-1)).toEqual(status);
    const outcome = reason === 'expired' ? 'rejected' : 'uncertain';
    expect(getChangeOutcome(shared, 'X')).toBe(outcome);
    expect(shared.settled?.X).toBe(reason === 'expired' ? 'expired' : undefined);
    writer.client.close();
    peer.client.close();
    await first.store.close();
    await second.store.close();
    const reader = setupClient(first.store);
    const reopened = await reader.client.open(owner);
    expect(reopened).toEqual(shared);
    expect(reader.statuses.at(-1)).toEqual(status);
    checkExport(reopened, local.records);
    reader.client.close();
  });

it('T140 R1 #1: a repeated quota failure still supersedes a delayed reservation', async () => {
  const { client, remote, connect } = await prepareDispatch('edit');
  remote.next = 'quota';
  expect(await client.retry()).toBe(true);
  const peer = setupClient(connect(), remote, 'peer');
  const before = await peer.client.open('A');
  expect(before.pending[0].error).toBe('quota');
  const reserved = delayReservationCompletion();
  const delayed = client.retry();
  await reserved.entered;
  remote.next = 'quota';
  expect(await peer.client.retry()).toBe(true);
  // 同じ拒否が続いたため、待ち行列だけを比べると元の予約も有効に見える。
  expect((await peer.read()).pending).toEqual(before.pending);
  reserved.release();
  expect(await delayed).toBe(false);
  expect(remote.requests.map(row => row.change.id)).toEqual(['seed', 'X', 'X']);
  const reopened = await connect().readShared('A');
  expect(getChangeOutcome(reopened, 'X')).toBe('rejected');
  expect(reopened.settled?.X).toBe('quota');
  peer.client.close();
});
