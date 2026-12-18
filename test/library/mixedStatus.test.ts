import { testMixedStatus } from './mixedStatus';
import { FakeRemote } from './syncScene';

testMixedStatus((_owner, beforePublication) => {
  const remote = new FakeRemote();
  return {
    read: owner => remote.read(owner),
    isAcknowledged: (owner, id) => remote.isAcknowledged(owner, id),
    async publish(owner, change) {
      try {
        await beforePublication();
      } catch {
        return { kind: 'failed', code: 'offline' };
      }
      return remote.publish(owner, change);
    },
  };
});
