import { testAttemptSettlement } from './attemptSettlement';
import { FakeRemote } from './syncScene';

testAttemptSettlement(() => new FakeRemote());
