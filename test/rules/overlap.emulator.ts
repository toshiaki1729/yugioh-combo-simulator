import { testFailedReads } from '../library/overlap';
import { testAdoptionOrder } from '../library/overlapAdoption';
import { testDelayedDelivery } from '../library/overlapDelivery';
import { testRecoveryOrder } from '../library/overlapRecovery';
import { makeDevice } from './device';

testFailedReads(owner => makeDevice(owner).remote);
testAdoptionOrder(owner => makeDevice(owner).remote);
testDelayedDelivery(owner => makeDevice(owner).remote);
testRecoveryOrder(owner => makeDevice(owner).remote);
