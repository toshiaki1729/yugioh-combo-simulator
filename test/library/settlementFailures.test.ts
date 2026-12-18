import { testSettlementFailures } from './settlementFailures';
import { FakeRemote } from './syncScene';

testSettlementFailures(() => new FakeRemote());
