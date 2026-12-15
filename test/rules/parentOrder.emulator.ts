import { testParentOrder } from '../library/parentOrder';
import { makeDevice } from './device';

testParentOrder(owner => ({
  remote: makeDevice(owner).remote,
  stage: afterStage => makeDevice(owner, afterStage).remote,
}));
