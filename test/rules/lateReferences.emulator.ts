import { testLateReferences } from '../library/lateReferences';
import { makeDevice } from './device';

testLateReferences(owner => makeDevice(owner).remote);
