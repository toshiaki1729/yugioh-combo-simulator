import { testRecoveryBoundary } from '../library/recoveryBoundary';
import { makeDevice } from './device';

testRecoveryBoundary(owner => makeDevice(owner).remote);
