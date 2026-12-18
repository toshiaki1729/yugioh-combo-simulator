import { checkPublication } from '../../src/library/publication';
import { testParentOrder } from './parentOrder';
import { FakeRemote } from './syncScene';

testParentOrder(() => {
  const remote = new FakeRemote();
  return {
    remote,
    stage: afterStage => ({
      async publish(owner, change) {
        const { image } = await remote.read(owner);
        if (checkPublication(image, change) !== 'ok') throw Error('Cannot stage');
        await afterStage();
        return remote.publish(owner, change);
      },
    }),
  };
});
