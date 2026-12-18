import { testFailedReads } from './overlap';
import { testAdoptionOrder } from './overlapAdoption';
import { testDelayedDelivery } from './overlapDelivery';
import { testRecoveryOrder } from './overlapRecovery';
import { FakeRemote } from './syncScene';

testFailedReads(() => new FakeRemote());
testAdoptionOrder(() => new FakeRemote());
testDelayedDelivery(() => new FakeRemote());
testRecoveryOrder(() => new FakeRemote());
