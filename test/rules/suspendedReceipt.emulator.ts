import { testSuspendedGuards } from '../library/suspendedGuards';
import { testSuspendedReceipt } from '../library/suspendedReceipt';
import { makeDevice } from './device';

testSuspendedReceipt(owner => makeDevice(owner).remote);
testSuspendedGuards(owner => makeDevice(owner).remote);
