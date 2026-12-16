import { testOwnerHistory } from '../library/ownerHistory';
import { makeDevice } from './device';

testOwnerHistory(owner => makeDevice(owner).remote);
