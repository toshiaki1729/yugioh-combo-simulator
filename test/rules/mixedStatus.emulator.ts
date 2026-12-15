import { testMixedStatus } from '../library/mixedStatus';
import { makeDevice } from './device';

testMixedStatus((owner, beforePublication) => makeDevice(owner, beforePublication).remote);
