import { checkDeletionMembership } from './deletionMembership';
import { FakeRemote } from './syncScene';

checkDeletionMembership(owner => {
  const remote = new FakeRemote();
  return {
    connect: () => remote,
    async damage(_, keys, missing) {
      for (const key of keys) {
        const address = JSON.stringify([owner, key]);
        if (missing) remote.records.delete(address);
        else remote.records.set(address, ' {');
      }
    },
  };
});
