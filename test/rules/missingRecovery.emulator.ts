import { collection, deleteDoc, doc, getDoc, getDocs } from 'firebase/firestore/lite';
import { expect, it } from 'vitest';
import { checkMissingRecovery, checkQueuedDeletion, deletionCases } from '../library/missingRecovery';
import { makeDevice } from './device';

it.each([true, false])('deletes a missing card, counts live bytes and restores (offline rename %s)',
  async pendingRename => {
    const owner = crypto.randomUUID();
    const { database } = makeDevice(owner);
    const documents = collection(database, 'users', owner, 'records');
    const head = doc(database, 'users', owner, 'state', 'head');
    await checkMissingRecovery(owner, () => makeDevice(owner).remote, pendingRename, async raw => {
      const rows = await getDocs(documents);
      await deleteDoc(rows.docs.find(row => row.get('payload') === raw)!.ref);
    }, async records => {
      expect((await getDocs(documents)).size).toBe(Object.keys(records).length);
      expect((await getDoc(head)).get('bytes')).toBe(Buffer.byteLength(JSON.stringify(records)) - 1);
    });
  });

it.each(deletionCases)('refusal, fresh deletion then damage ($outcome, mixed $mixed, later $laterEdit)', async row => {
  const owner = crypto.randomUUID();
  const { database } = makeDevice(owner);
  const documents = collection(database, 'users', owner, 'records');
  await checkQueuedDeletion(owner, () => makeDevice(owner).remote, async raw => {
    const rows = await getDocs(documents);
    await deleteDoc(rows.docs.find(row => row.get('payload') === raw)!.ref);
  }, row);
});
