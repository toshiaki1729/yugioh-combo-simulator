import { expect, it } from 'vitest';
import { createMemoryStore } from '../../src/library';
import { createFirestoreRemote } from '../../src/storage/firebaseRemote';
import { testAttemptSettlement } from '../library/attemptSettlement';
import { makeRecords } from '../library/syncScene';
import { makeDevice } from './device';

testAttemptSettlement(owner => makeDevice(owner).remote);

it('C71: the original account retains positive Firestore replies during an owner switch', async () => {
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const { database } = makeDevice(owner);
  const store = createMemoryStore();
  const blank = await store.consent(owner, 'writer', true);
  const { records } = makeRecords();
  const initial = await store.commit(owner, 'writer', blank, records, blank.selection, 'X');
  let active = owner;
  let hasStaged = false;
  // 先頭の切り替えを許可した直後にログイン先を変え、元の利用者の応答を待つ。
  const remote = createFirestoreRemote(database, () => {
    if (hasStaged) queueMicrotask(() => { active = other; });
    return active;
  }, async () => { hasStaged = true; });
  const change = initial.pending[0];
  expect(await remote.publish(owner, change)).toEqual({ kind: 'acknowledged', changeId: 'X' });
  expect(active).toBe(other);
  expect(await remote.isAcknowledged(owner, 'X')).toMatchObject({ code: 'expired' });
  active = owner;
  const lookup = remote.isAcknowledged(owner, 'X');
  active = other;
  expect(await lookup).toBe(true);
  expect(await remote.publish(owner, change)).toMatchObject({ code: 'expired', definitive: true });
});
