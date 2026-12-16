import { testTabSettlements } from '../library/tabSettlements';
import { makeDevice } from './device';

testTabSettlements(owner => makeDevice(owner).remote);
