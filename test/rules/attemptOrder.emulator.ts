import { testAttemptOrder } from '../library/attemptOrder';
import { makeDevice } from './device';

testAttemptOrder(owner => makeDevice(owner).remote);
