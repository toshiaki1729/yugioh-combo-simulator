import { isDeepStrictEqual } from 'node:util';
import { expect, it } from 'vitest';
import { advanceStoreSnapshot } from '../../src/library';
import {
  checkBoundedRecovery, checkPendingAtLimit, checkQuotaRefusal, download, first, nearLimit,
  orders, pendingOrders, third,
} from './boundedScene';
import { FakeRemote, setupClient } from './syncScene';

it.each([false, true])('R5 #4: quota preflight preserves only earlier uncertainty (%s)',
  async earlier => checkQuotaRefusal(new FakeRemote(), 'A', earlier), 60_000);

it.each(orders)('C61: independent edit $edit winner read by $reader tab retains its value and revision',
  async order => checkBoundedRecovery(new FakeRemote(), 'A', order), 60_000);

it.each(pendingOrders)('C61: near-limit edits starting with $start are archived by $reader tab',
  async order => checkPendingAtLimit(new FakeRemote(), 'A', order), 60_000);

it('C61: an oversized download leaves the working image, queue and existing copy intact', async () => {
  const { base, winner, loss, name } = nearLimit();
  const { client, remote, store } = setupClient();
  await client.open('A');
  const empty = await client.consent(true);
  await client.save(empty, base, empty.selection);
  await client.whenIdle();
  const seed = await store.readShared('A');
  const competing = advanceStoreSnapshot(seed, winner, seed.selection, 'device').pending[0];
  expect((await remote.publish('A', competing)).kind).toBe('acknowledged');
  await client.save(seed, loss, seed.selection);
  await client.whenIdle();
  const losing = await client.open('A');
  remote.next = 'offline';
  await client.save(losing, { ...loss, [third]: name('F', 'F') }, seed.selection);
  await client.whenIdle();
  const before = await store.readShared('A');
  expect(before.pending.map(row => row.error)).toEqual(['conflict', 'offline']);
  const copies = await client.listConflicts();
  expect(copies.map(row => row.id)).toEqual(['tab-2']);
  const image = (await remote.read('A')).image;
  remote.read = async () => ({ kind: 'loaded', image: {
    ...image, records: { ...winner, [first]: loss[first] },
  } });
  expect((await client.loadWinner()).kind).toBe('failed');
  expect(isDeepStrictEqual(await store.readShared('A'), before)).toBe(true);
  expect(isDeepStrictEqual(await client.listConflicts(), copies)).toBe(true);
  expect(isDeepStrictEqual(download(copies[0].records), loss)).toBe(true);
}, 30_000);

it('C61 #2: reconstructs both losing edits before a larger unrelated winner was loaded', async () => {
  const { base, winner, loss, name } = nearLimit();
  const { store, client, remote, read } = setupClient();
  await client.open('A');
  const empty = await client.consent(true);
  await client.save(empty, base, empty.selection);
  await client.whenIdle();
  const seed = await read();
  remote.next = 'offline';
  const earlier = await client.save(seed, loss, seed.selection);
  await client.whenIdle();
  const shortened = { ...loss, [first]: name('D', 'short') };
  await client.save(earlier, shortened, seed.selection);
  await client.whenIdle();
  const remoteChange = advanceStoreSnapshot(seed, winner, seed.selection, 'other');
  expect((await remote.publish('A', remoteChange.pending[0])).kind).toBe('acknowledged');
  expect((await client.loadWinner()).kind).toBe('loaded');
  await client.retry();
  const copies = await store.listConflicts('A');
  expect(copies.map(copy => copy.id)).toEqual(['tab-2', 'tab-3']);
  expect(download(copies[0].records)).toEqual(loss);
  expect(download(copies[1].records)).toEqual(shortened);
  await client.removeConflict('tab-2');
  expect((await client.listConflicts()).map(copy => copy.id)).toEqual(['tab-3']);
}, 30_000);

it.each([false, true])('C61 #3: keeps an accepted independent edit in a bounded losing view after reload (remove latest %s)', async remove => {
  const { base, winner, loss, name } = nearLimit();
  const { client, store } = setupClient();
  const empty = await client.open(null);
  const seed = await client.save(empty, base, empty.selection);
  await store.commit(null, 'other', seed, winner, empty.selection, 'winner');
  const rejected = await client.save(seed, loss, seed.selection);
  expect(rejected.conflict).toBe(true);
  const continued = remove ? { ...loss, [first]: name('D', 'c'.repeat(180 * 1024)) } : loss;
  const newer = remove ? await client.save(rejected, continued, seed.selection) : rejected;
  const edited = { ...continued, [third]: name('F', 'USERCHANGE') };
  const result = await client.saveWithOutcome(newer, edited, seed.selection);
  expect(result.snapshot.refusal).toBeUndefined();
  expect(result.isConflict).toBe(false);
  expect((await store.readShared(null)).records[third]).toBe(edited[third]);
  expect(result.snapshot.records[third]).toBe(edited[third]);
  client.close();
  const reopened = await client.open(null);
  expect(reopened.revisions[third]).toBe(remove ? 'tab-4' : 'tab-3');
  expect(download(reopened.records)).toEqual(edited);
  expect(download((await client.listConflicts())[0].records)).toEqual(loss);
  if (!remove) return;
  await client.removeConflict('tab-3');
  expect(download((await client.open(null)).records)).toEqual({ ...loss, [third]: edited[third] });
}, 30_000);
