import { testAttemptOrder } from './attemptOrder';
import { FakeRemote } from './syncScene';

testAttemptOrder(() => new FakeRemote());
