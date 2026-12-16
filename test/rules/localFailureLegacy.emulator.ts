import { testDispatchBoundary } from '../library/localFailureDispatch';
import { testLegacyStore } from '../library/localFailureLegacy';
import { makeDevice } from './device';

testLegacyStore(owner => makeDevice(owner).remote);
testDispatchBoundary(owner => makeDevice(owner).remote);
