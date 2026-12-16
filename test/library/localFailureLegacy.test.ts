import { testDispatchBoundary } from './localFailureDispatch';
import { testLegacyStore } from './localFailureLegacy';
import { FakeRemote } from './syncScene';

testLegacyStore(() => new FakeRemote());
testDispatchBoundary(() => new FakeRemote());
