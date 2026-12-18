import { testRecoveryBoundary } from './recoveryBoundary';
import { FakeRemote } from './syncScene';

testRecoveryBoundary(() => new FakeRemote());
