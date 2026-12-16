import { testTabSettlements } from './tabSettlements';
import { FakeRemote } from './syncScene';

testTabSettlements(() => new FakeRemote());
