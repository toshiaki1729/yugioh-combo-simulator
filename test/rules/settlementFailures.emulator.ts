import { testSettlementFailures } from '../library/settlementFailures';
import { makeDevice } from './device';

testSettlementFailures(owner => makeDevice(owner).remote);
