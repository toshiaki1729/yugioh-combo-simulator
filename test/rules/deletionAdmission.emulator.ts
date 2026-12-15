import { collection, deleteDoc, getDocs } from 'firebase/firestore/lite';
import { testDeletionAdmission } from '../library/deletionAdmission';
import { makeDevice } from './device';

testDeletionAdmission(owner => {
  const { remote, database } = makeDevice(owner);
  return {
    remote,
    async removeCard(raw) {
      const records = await getDocs(collection(database, 'users', owner, 'records'));
      const card = records.docs.find(row => row.get('payload') === raw);
      if (!card) throw Error('Missing seed card');
      await deleteDoc(card.ref);
    },
  };
});
