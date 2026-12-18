import { collection, getDocs, updateDoc } from 'firebase/firestore/lite';
import { testMixedOutcomes } from '../library/mixedOutcomes';
import { makeDevice } from './device';

testMixedOutcomes(owner => {
  const { database, remote } = makeDevice(owner);
  return {
    service: remote,
    async damage(_key, payload) {
      const documents = await getDocs(collection(database, 'users', owner, 'records'));
      const card = documents.docs.find(row => row.get('payload') === payload)!;
      await updateDoc(card.ref, { payload: ' {' });
    },
  };
});
